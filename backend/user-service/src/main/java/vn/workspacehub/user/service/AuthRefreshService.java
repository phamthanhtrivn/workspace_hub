package vn.workspacehub.user.service;

import org.springframework.stereotype.Service;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import vn.workspacehub.user.common.AuthPolicy;
import vn.workspacehub.user.dto.response.LoginResponseDto;
import vn.workspacehub.user.entity.RefreshToken;
import vn.workspacehub.user.entity.User;
import vn.workspacehub.user.enums.UserStatus;
import vn.workspacehub.user.exception.BusinessException;
import vn.workspacehub.user.repository.RefreshTokenRepository;
import vn.workspacehub.user.repository.UserRepository;
import vn.workspacehub.user.util.HashUtils;
import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;

/** Internal collaborator; authentication transactions are owned by the AuthService facade. */
@Slf4j
@Service
@RequiredArgsConstructor
public class AuthRefreshService {
    private final SessionRevocationPublisher revocations;
    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final AuthTokenIssuer tokens;
    private final AuthServletAdapter servlet;
    private final AuthResponseMapper responses;
    @Value("${jwt.secret_key}")
    private String jwtSecret;

    public LoginResponseDto refresh(HttpServletRequest request, HttpServletResponse response) {
        String rawRefreshToken = servlet.extractRefreshToken(request);

        if (rawRefreshToken == null || rawRefreshToken.isBlank()) {
            return null;
        }

        String tokenHash = HashUtils.hmacSha256(rawRefreshToken, jwtSecret);

        Optional<UUID> userId = refreshTokenRepository.findUserIdByTokenHash(tokenHash);
        if (userId.isEmpty()) return null;
        // Always lock the user before the token, matching reset/login lock ordering.
        Optional<User> userOpt = userRepository.findForUpdateById(userId.get());
        if (userOpt.isEmpty()) return null;
        Optional<RefreshToken> storedTokenOpt = refreshTokenRepository.findForUpdateByTokenHash(tokenHash);
        if (storedTokenOpt.isEmpty()) {
            return null;
        }
        RefreshToken storedToken = storedTokenOpt.get();

        if (storedToken.isRevoked()) {
            if (storedToken.getRotatedAt() != null)
                refreshTokenRepository.revokeFamily(storedToken.getFamilyId(), LocalDateTime.now());
            revocations.revoked(userId.get(), storedToken.getFamilyId());
            return null;
        }

        if (userOpt.get().getStatus() != UserStatus.ACTIVE || !userOpt.get().isEmailVerified()) {
            refreshTokenRepository.revokeAllForUser(userId.get(), LocalDateTime.now());
            revocations.revoked(userId.get(), null);
            return null;
        }

        if (storedToken.getExpiresAt().isBefore(LocalDateTime.now())) {
            revokeToken(storedToken);
            return null;
        }

        String currentIp = servlet.getClientIpAddress(request);
        AuthServletAdapter.ClientAgent agent = servlet.readAgent(request);
        String currentBrowser = agent.browser();
        String currentOs = agent.operatingSystem();

        boolean browserMismatch = storedToken.getBrowser() != null && !storedToken.getBrowser().equals(currentBrowser);
        boolean osMismatch = storedToken.getOperatingSystem() != null
                && !storedToken.getOperatingSystem().equals(currentOs);

        if (browserMismatch || osMismatch) {
            refreshTokenRepository.revokeFamily(storedToken.getFamilyId(), LocalDateTime.now());
            revocations.revoked(userId.get(), storedToken.getFamilyId());
            throw new BusinessException(AuthPolicy.SESSION_ANOMALY);
        }

        // Public IPs rotate routinely (ISP leases, IPv6 privacy addresses, Wi-Fi/mobile switches),
        // so an IP change is recorded on the rotated token but never ends the session.
        boolean sameIp = currentIp != null && currentIp.equals(storedToken.getIpAddress());
        if (!sameIp) {
            log.info("Refresh token family {} of user {} rotated from a new IP address",
                    storedToken.getFamilyId(), userId.get());
        }

        revokeToken(storedToken);
        storedToken.setRotatedAt(LocalDateTime.now());
        String replacement = tokens.createAndSaveRefreshToken(userOpt.get(), request, currentIp,
                storedToken.getFamilyId(), storedToken.getExpiresAt(),
                sameIp ? storedToken.getLocation() : null);
        servlet.setRefreshTokenCookie(response, replacement, storedToken.getExpiresAt());
        return responses.buildLoginResponse(userOpt.get(), storedToken.getFamilyId());
    }

    public void revokeToken(RefreshToken token) {
        token.setRevoked(true);
        token.setRevokedAt(LocalDateTime.now());
        refreshTokenRepository.save(token);
    }
}
