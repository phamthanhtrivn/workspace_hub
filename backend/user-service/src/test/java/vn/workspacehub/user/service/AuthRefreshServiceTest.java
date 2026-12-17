package vn.workspacehub.user.service;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import vn.workspacehub.user.dto.response.LoginResponseDto;
import vn.workspacehub.user.entity.RefreshToken;
import vn.workspacehub.user.entity.User;
import vn.workspacehub.user.enums.UserStatus;
import vn.workspacehub.user.exception.BusinessException;
import vn.workspacehub.user.repository.RefreshTokenRepository;
import vn.workspacehub.user.repository.UserRepository;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AuthRefreshServiceTest {
    private static final String LOGIN_IP = "203.0.113.10";
    private static final String NEW_IP = "198.51.100.20";
    private static final String LOGIN_LOCATION = "Ho Chi Minh City, Vietnam";

    private final SessionRevocationPublisher revocations = mock(SessionRevocationPublisher.class);
    private final UserRepository userRepository = mock(UserRepository.class);
    private final RefreshTokenRepository refreshTokenRepository = mock(RefreshTokenRepository.class);
    private final AuthTokenIssuer tokens = mock(AuthTokenIssuer.class);
    private final AuthServletAdapter servlet = mock(AuthServletAdapter.class);
    private final AuthResponseMapper responses = mock(AuthResponseMapper.class);
    private final HttpServletRequest request = mock(HttpServletRequest.class);
    private final HttpServletResponse response = mock(HttpServletResponse.class);

    private final UUID userId = UUID.randomUUID();
    private final UUID familyId = UUID.randomUUID();
    private final User user = mock(User.class);
    private RefreshToken storedToken;
    private AuthRefreshService service;

    @BeforeEach
    void setUp() {
        service = new AuthRefreshService(revocations, userRepository, refreshTokenRepository, tokens, servlet, responses);
        ReflectionTestUtils.setField(service, "jwtSecret", "test-secret");

        storedToken = RefreshToken.builder()
                .familyId(familyId)
                .expiresAt(LocalDateTime.now().plusDays(3))
                .ipAddress(LOGIN_IP)
                .browser("Chrome")
                .operatingSystem("Windows")
                .location(LOGIN_LOCATION)
                .revoked(false)
                .build();

        when(user.getStatus()).thenReturn(UserStatus.ACTIVE);
        when(user.isEmailVerified()).thenReturn(true);
        when(servlet.extractRefreshToken(request)).thenReturn("raw-refresh-token");
        when(refreshTokenRepository.findUserIdByTokenHash(anyString())).thenReturn(Optional.of(userId));
        when(userRepository.findForUpdateById(userId)).thenReturn(Optional.of(user));
        when(refreshTokenRepository.findForUpdateByTokenHash(anyString())).thenReturn(Optional.of(storedToken));
        when(tokens.createAndSaveRefreshToken(any(), any(), any(), any(), any(), any())).thenReturn("rotated-token");
        when(responses.buildLoginResponse(user, familyId)).thenReturn(mock(LoginResponseDto.class));
    }

    @Test
    void ipChangeRotatesTokenWithoutRevokingTheSession() {
        givenClient(NEW_IP, "Chrome", "Windows");

        assertNotNull(service.refresh(request, response));

        verify(refreshTokenRepository, never()).revokeFamily(any(), any());
        verify(revocations, never()).revoked(any(), any());
        verify(tokens).createAndSaveRefreshToken(user, request, NEW_IP, familyId, storedToken.getExpiresAt(), null);
        verify(servlet).setRefreshTokenCookie(response, "rotated-token", storedToken.getExpiresAt());
        assertTrue(storedToken.isRevoked());
    }

    @Test
    void sameIpReusesStoredLocationInsteadOfLookingItUpAgain() {
        givenClient(LOGIN_IP, "Chrome", "Windows");

        assertNotNull(service.refresh(request, response));

        verify(tokens).createAndSaveRefreshToken(user, request, LOGIN_IP, familyId,
                storedToken.getExpiresAt(), LOGIN_LOCATION);
    }

    @Test
    void browserChangeStillRevokesTheSession() {
        givenClient(LOGIN_IP, "Firefox", "Windows");

        assertThrows(BusinessException.class, () -> service.refresh(request, response));

        verify(refreshTokenRepository).revokeFamily(eq(familyId), any());
        verify(revocations).revoked(userId, familyId);
        verify(tokens, never()).createAndSaveRefreshToken(any(), any(), any(), any(), any(), any());
    }

    @Test
    void operatingSystemChangeStillRevokesTheSession() {
        givenClient(LOGIN_IP, "Chrome", "Linux");

        assertThrows(BusinessException.class, () -> service.refresh(request, response));

        verify(refreshTokenRepository).revokeFamily(eq(familyId), any());
    }

    private void givenClient(String ip, String browser, String operatingSystem) {
        when(servlet.getClientIpAddress(request)).thenReturn(ip);
        when(servlet.readAgent(request)).thenReturn(new AuthServletAdapter.ClientAgent(browser, operatingSystem));
    }
}
