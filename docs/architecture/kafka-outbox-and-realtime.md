# Kafka, Outbox và Socket.IO trong WorkspaceHub

Tài liệu mô tả theo mã nguồn trong working tree, gồm luồng Meeting/Recording hiện tại. Các luồng được đọc tĩnh từ code và chưa được xác nhận bằng broker hoặc browser đang chạy.

| Thành phần | Vai trò |
| --- | --- |
| Kafka | Chuyển sự kiện giữa các backend service. |
| Outbox | Ghi bền vững ý định gửi vào PostgreSQL để worker xử lý và thử lại. |
| Socket.IO | Đẩy trạng thái hoặc tín hiệu realtime đến các trình duyệt đang kết nối. |
| Redis adapter | Chuyển broadcast Socket.IO giữa các replica của cùng service. |
| LiveKit | Truyền audio, video và screen track trong Meeting. |

```mermaid
flowchart LR
    A["Service xử lý nghiệp vụ"] --> B["PostgreSQL: dữ liệu + outbox"]
    B --> C["Worker đọc outbox"]
    C --> D["Kafka topic"]
    A -->|"Một số luồng publish trực tiếp"| D
    D --> E["Consumer của service nhận"]
    E --> F["Cập nhật DB, snapshot hoặc thực hiện tác vụ"]
    F -->|"Khi cần cập nhật UI"| G["Socket.IO gateway"]
    A -->|"Một số luồng phát realtime trực tiếp"| G
    G --> H["Browser"]
```

## 1. Phát và nhận sự kiện Kafka

Producer chọn **topic** để định tuyến, **key** để nhóm record theo đối tượng và **value** để mang payload nghiệp vụ. Key thường là `userId`, `taskId`, `documentId` hoặc `recipientId`. Với các lần gửi dùng cùng cách phân vùng, key của một đối tượng giúp đưa record của đối tượng đó vào cùng partition. Kafka duy trì thứ tự trong từng partition. Script khởi tạo hiện tạo mỗi topic với một partition và replication factor 1. User dùng Spring `KafkaTemplate`. Project và Calendar dùng Nest `ClientKafka`. Document dùng KafkaJS trực tiếp. [Script khởi tạo topic](../../deploy/shared/kafka/init-topics.sh)

Consumer Nest đăng ký handler bằng `@EventPattern(TOPIC)`. Vị trí đọc được theo dõi bằng **offset theo consumer group và partition**. Các replica trong cùng group chia nhau xử lý partition. Các group khác nhau đọc độc lập, nên một event profile có thể được Communication, Project, Calendar và Document xử lý cho DB riêng của từng service. [Cấu hình consumer Communication](../../backend/communication-service/src/infrastructure/kafka/kafka.config.ts)

| Topic | Producer → Consumer | Xử lý ở đích |
| --- | --- | --- |
| `user-profile-events` | User → Communication, Project, Calendar, Document | Cập nhật hoặc vô hiệu hóa bản sao profile cục bộ. Envelope có `eventId`, `schemaVersion`, `revision` và `occurredAt`. [User outbox](../../backend/user-service/src/main/java/vn/workspacehub/user/events/UserEventOutbox.java) |
| `user-direct-message-settings-events` | User → Communication | Khi người dùng đổi quyền nhận DM mới, tìm DM chưa có tin nhắn và phát `direct_message_permission_updated` cho participant còn lại. [DM privacy consumer](../../backend/communication-service/src/modules/direct-conversation/direct-message-privacy.consumer.ts) |
| `project-task-sync-v1` | Project → Communication | Áp dụng task snapshot theo `version`, cập nhật các thẻ task đã chia sẻ trong Chat rồi phát `message_updated`. [Task sync consumer](../../backend/communication-service/src/modules/task-sync/task-sync.consumer.ts) |
| `notification-topic` | Communication, Project, Calendar, Document → Notification | Xử lý theo `type`, thường lưu notification và phát `new_notification`. Một số loại cập nhật notification có sẵn, ví dụ trạng thái lời mời họp. [Notification consumer](../../backend/notification-service/src/modules/notification/events/space-notification.event.ts) |
| `calendar-reminder-events` | Calendar → Notification | Scheduler phát `CALENDAR_REMINDER_DUE` khi đến giờ. Consumer xử lý từng người nhận và kênh email hoặc in-app, có bản ghi delivery để kiểm soát gửi lại. [Reminder scheduler](../../backend/calendar-service/src/modules/reminder-dispatch/reminder-dispatch.service.ts) · [Reminder consumer](../../backend/notification-service/src/modules/notification/events/calendar-reminder.event.ts) |
| `document-access-realtime-v1` | Document → Communication | Gửi danh sách ID tài liệu bị ảnh hưởng, gồm cả mục con khi áp dụng. Consumer tìm các channel/DM chứa tài liệu và phát `document_access_updated` để Chat tải lại quyền truy cập. [Document producer](../../backend/document-service/src/modules/document/document-access-realtime.publisher.ts) · [Document access consumer](../../backend/communication-service/src/modules/document-access-realtime/document-access-realtime.consumer.ts) |

Script cũng tạo `project-task-events`. Khi tìm trong code hiện tại, topic này chỉ xuất hiện ở khâu khởi tạo và reset local. Luồng đồng bộ thẻ task dùng `project-task-sync-v1`. [Script khởi tạo topic](../../deploy/shared/kafka/init-topics.sh) · [Script reset local](../../backend/scripts/reset-local-workspace.mjs)

## 2. Outbox lưu gì và vì sao cần?

Khi sửa task, Project cần lưu task mới và báo cho Communication. Nếu process chết sau khi lưu DB và trước khi publish Kafka, thẻ task trong Chat có thể bị cũ. Transactional outbox giải quyết khoảng trống này bằng cách ghi **task và hàng `task_sync_outbox` trong cùng transaction**. Khi rollback, cả hai thao tác cùng bị hủy. Khi commit, hàng outbox tồn tại để worker xử lý, kể cả khi app restart hoặc Kafka đang lỗi. [Task mutation](../../backend/project-service/src/modules/task/task-mutation.service.ts)

### Vòng xử lý của worker

1. **Claim hàng đến hạn.** Worker thường dùng `FOR UPDATE SKIP LOCKED` và ghi lease hoặc thời điểm khóa. Các replica có thể lấy những hàng khác nhau. Nếu worker chết, hàng hết hạn có thể được lấy lại.
2. **Gửi.** Worker lấy payload đã lưu, gửi đến đích và chờ kết quả. Task sync dùng `taskId` làm key và chờ bản có `version` thấp hơn của cùng task được gửi trước.
3. **Hoàn tất hoặc lên lịch thử lại.** Worker cập nhật `delivered_at`, `PUBLISHED`, `SENT` hoặc xóa hàng, tùy bảng. Nếu gửi lỗi, worker tăng số lần thử và dời `next_attempt_at`. Một số worker giới hạn số lần thử.

[Task sync worker](../../backend/project-service/src/modules/task-sync/task-sync-outbox.service.ts) · [Document notification worker](../../backend/document-service/src/modules/document/document-notification-outbox.service.ts)

### Các bảng và đường gửi hiện có

| Service | Bảng hoặc cơ chế | Đường gửi |
| --- | --- | --- |
| User | `user_event_outbox` ghi cùng transaction nghiệp vụ. | Relay gửi profile và DM settings qua Kafka theo `revision` của từng user. [User relay](../../backend/user-service/src/main/java/vn/workspacehub/user/events/UserEventOutboxRelay.java) |
| Project | `task_sync_outbox` và `notification_outbox`. | Task sync và notification đi Kafka. Email lời mời và một số cập nhật trạng thái lời mời đi qua HTTP nội bộ. [Project notification outbox](../../backend/project-service/src/modules/notification-outbox/notification-outbox.service.ts) · [Notification adapter](../../backend/project-service/src/common/adapters/http-notification.adapter.ts) |
| Communication | `notification_delivery_outbox` qua `DurableKafkaProducer`. | `emit()` hoàn tất khi ghi xong outbox. Worker mới gọi Kafka. Tính nguyên tử với mutation có ở các call site truyền cùng transaction. [Durable Kafka producer](../../backend/communication-service/src/infrastructure/kafka/durable-kafka-producer.ts) |
| Calendar | `notification_outbox` cho lời mời và thay đổi lịch. Reminder đến giờ dùng trạng thái dispatch ngay trên bản ghi reminder. | Thay đổi lịch đi `notification-topic`. Reminder đến giờ đi `calendar-reminder-events`. [Calendar notification outbox](../../backend/calendar-service/src/modules/calendar-event/calendar-notification-outbox.service.ts) · [Reminder dispatch](../../backend/calendar-service/src/modules/reminder-dispatch/reminder-dispatch.service.ts) |
| Document | `document_notification_outbox` cho thông báo chia sẻ và thay đổi quyền. | Notification đi Kafka qua worker. Event làm mới quyền trong Chat gửi Kafka trực tiếp. Nếu send thất bại, publisher ghi log và không tạo hàng outbox để worker gửi lại. [Document notification worker](../../backend/document-service/src/modules/document/document-notification-outbox.service.ts) · [Document access publisher](../../backend/document-service/src/modules/document/document-access-realtime.publisher.ts) |

`conversation_ai_outbox` cũng lưu việc cần xử lý lại, với đích là phát reply AI vào realtime Chat. [Conversation AI worker](../../backend/communication-service/src/modules/conversation-ai/conversation-ai.service.ts)

### Khi gửi trùng hoặc gặp lỗi

- Kafka đã nhận record nhưng worker có thể chết trước khi đánh dấu outbox hoàn tất. Lần retry có thể publish lại cùng event. Notification dùng `deliveryId` cùng `recipientId` để tránh tạo trùng bản ghi. Task sync so `version` và bỏ qua cập nhật thẻ nếu nội dung đã giống. [Notification mutation](../../backend/notification-service/src/modules/notification/notification-mutation.service.ts) · [Task sync apply](../../backend/communication-service/src/modules/task-sync/task-sync.service.ts)
- Một số consumer dùng interceptor để ghi event sai contract vào `rejected_kafka_events` theo topic, partition và offset. Với lỗi phụ thuộc tạm thời hoặc lỗi lúc ghi bản ghi cách ly, interceptor trả lỗi có thể retry. Một số handler tự log hoặc bỏ qua payload sai theo contract của luồng đó. [Notification interceptor](../../backend/notification-service/src/common/interceptors/invalid-kafka-event.interceptor.ts) · [Document access consumer](../../backend/communication-service/src/modules/document-access-realtime/document-access-realtime.consumer.ts)
- Bước **publish thành công**, bước **consumer xử lý xong** và bước **browser nhận event** có trạng thái riêng. Khi kiểm tra một event bị chậm, lần theo trạng thái outbox, topic/group/offset, kết quả xử lý ở DB đích, rồi kết nối và room của browser.

## 3. Luồng Socket.IO realtime

```mermaid
sequenceDiagram
    participant B as Browser
    participant K as Kong
    participant S as Socket.IO gateway
    participant P as Service hoặc Kafka consumer
    B->>K: Kết nối Socket.IO với access token
    K->>S: Route theo socket path
    S->>S: Xác thực session và join room
    opt Người dùng mở ngữ cảnh cần subscribe
        B->>S: Join channel, DM, project hoặc meeting
        S->>S: Kiểm tra quyền theo ngữ cảnh
    end
    P->>S: Publish event vào room đích
    S-->>B: Gửi cho các socket đủ điều kiện
    B->>B: Cập nhật cache hoặc gọi API lấy trạng thái mới
```

Gateway kiểm tra token/session ở handshake. Session middleware còn áp dụng ở packet vào và khi phát event ra. Room là nhóm socket nhận event, ví dụ nhiều tab của cùng user hoặc thành viên một meeting. Redis adapter chuyển broadcast đến socket nằm ở replica khác của cùng service. [Kong socket routes](../../backend/kong-gateway/kong.docker.yml) · [Socket session middleware](../../backend/communication-service/src/common/auth/socket-session.ts) · [Redis adapter](../../backend/communication-service/src/common/auth/session-redis.adapter.ts)

| Socket path | Browser gửi gì và nhận gì |
| --- | --- |
| `/communication.io` — Chat | Browser gửi tin nhắn thông thường bằng HTTP. Service lưu tin rồi `ChatSocketPublisher` phát `new_message` cho thành viên channel hoặc participant DM. Chiều socket từ browser có `join_conversation`, `join_direct_conversation`, `typing` và `typing_direct`. `useChatSocket` cập nhật hoặc invalidate cache theo event. [Chat socket handler](../../backend/communication-service/src/modules/socket/chat/chat-socket.handler.ts) · [Chat frontend listener](../../frontend/web/features/chat/hooks/socket/useChatSocket.ts) |
| `/communication.io` — Meeting | Meeting dùng chung kết nối Communication. `meeting:join` kiểm tra participant đang `JOINED` trước khi vào `meeting:<id>`. Backend phát thay đổi participant, host, chat, screen share và recording vào room họp hoặc room cá nhân. Emitter kiểm tra quyền nhận theo ngữ cảnh. LiveKit truyền media. Socket.IO truyền trạng thái nghiệp vụ như `meeting:screen_share_started`. [Communication gateway](../../backend/communication-service/src/modules/socket/communication.gateway.ts) · [Socket emitter](../../backend/communication-service/src/modules/socket/services/socket-event-emitter.ts) · [Meeting frontend listener](../../frontend/web/features/meeting/hooks/useMeetingSocket.ts) |
| `/project.io` — Project | Gateway join room cá nhân và các project người dùng sở hữu hoặc đang là thành viên active. `project:join` kiểm tra lại quyền truy cập. Mutation HTTP thành công có `@ProjectChange` phát `project:changed` tới room project và các user được nhắm đích. Frontend đồng bộ query liên quan. [Project gateway](../../backend/project-service/src/modules/socket/project.gateway.ts) · [Project interceptor](../../backend/project-service/src/modules/socket/project-socket.interceptor.ts) · [Project frontend manager](../../frontend/web/features/project/components/project-realtime-manager.tsx) |
| `/notification.io` — Notification | Gateway join room theo `userId`. Sau khi lưu notification, service phát `new_notification`. Các thay đổi khác có `notifications_changed`, `notification_updated`, `notification_deleted` và `notifications_deleted`. Frontend xử lý danh sách và unread count. [Notification gateway](../../backend/notification-service/src/modules/notification/notification.gateway.ts) · [Notification frontend listener](../../frontend/web/features/notification/hooks/useNotificationSocket.ts) |

Khi mất mạng hoặc token hết hạn, frontend có luồng reconnect riêng. Token hết hạn có thể kích hoạt refresh rồi kết nối lại với token mới. Các hook join lại room và đồng bộ dữ liệu qua API. Socket event phát lúc browser offline có thể bị bỏ lỡ. Tin nhắn hoặc notification đã lưu có thể xuất hiện sau khi refetch. Tín hiệu thoáng qua như `typing` có thể mất luôn. [Socket session recovery](../features/socket-session-recovery.md) · [Frontend socket recovery](../../frontend/web/lib/socket-recovery.ts)

## 4. Ví dụ đi xuyên qua các thành phần

### Sửa task đã chia sẻ trong Chat

1. Request HTTP vào Project. Một transaction cập nhật task và ghi hàng `task_sync_outbox`.
2. Khi mutation HTTP thành công, Project phát `project:changed` cho UI Project.
3. Độc lập với bước 2, worker phát `project-task-sync-v1` lên Kafka.
4. Communication cập nhật snapshot và nội dung thẻ task đã chia sẻ, rồi phát `message_updated` cho người dùng đủ quyền trong Chat.

UI Project có thể hiện dữ liệu mới trước Chat vì nhánh Chat đi qua worker và consumer. [Task mutation](../../backend/project-service/src/modules/task/task-mutation.service.ts) · [Project interceptor](../../backend/project-service/src/modules/socket/project-socket.interceptor.ts) · [Communication task sync](../../backend/communication-service/src/modules/task-sync/task-sync.service.ts)

### Recording hoàn thành

1. Worker đọc trạng thái recording đã lưu và phát `meeting:recording_updated` vào room họp.
2. Worker phát `meeting:recording_ready` cho owner và người được cấp quyền. Ở nhánh thất bại, event cá nhân là `meeting:recording_failed`.
3. Worker tạo job `NOTIFY`. Job ghi `notification_delivery_outbox`, sau đó relay gửi lên `notification-topic`.
4. Notification consumer xử lý, lưu thông báo và phát `new_notification` qua `/notification.io`.

Banner trong phòng họp và chuông thông báo có thể cập nhật ở hai thời điểm khác nhau. Banner theo luồng Meeting. Chuông theo bản ghi Notification. [Recording worker notifier](../../backend/communication-service/src/modules/meeting/services/recording-worker/recording-worker.notifier.ts) · [Frontend recording listener](../../frontend/web/features/meeting/hooks/useRecordingEvents.ts)
