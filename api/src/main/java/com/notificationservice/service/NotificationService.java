package com.notificationservice.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.notificationservice.dto.NotificationRequest;
import com.notificationservice.dto.NotificationResponse;
import com.notificationservice.model.Notification;
import com.notificationservice.model.NotificationStatus;
import com.notificationservice.repository.NotificationRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationService {

    private static final String QUEUE_KEY = "notification:queue";

    private final NotificationRepository repository;
    private final RedisTemplate<String, Object> redisTemplate;
    private final ObjectMapper objectMapper;

    public NotificationResponse enqueue(NotificationRequest request) {
        // 1. Persist to MySQL with PENDING status
        Notification notification = Notification.builder()
                .recipient(request.getRecipient())
                .subject(request.getSubject())
                .body(request.getBody())
                .status(NotificationStatus.PENDING)
                .build();

        notification = repository.save(notification);
        log.info("Notification {} saved with PENDING status", notification.getId());

        // 2. Push job to Redis queue
        try {
            Map<String, Object> job = new HashMap<>();
            job.put("id", notification.getId());
            job.put("recipient", notification.getRecipient());
            job.put("subject", notification.getSubject());
            job.put("body", notification.getBody());

            String jobJson = objectMapper.writeValueAsString(job);
            redisTemplate.opsForList().leftPush(QUEUE_KEY, jobJson);

            // 3. Update status to QUEUED
            notification.setStatus(NotificationStatus.QUEUED);
            repository.save(notification);
            log.info("Notification {} pushed to Redis queue", notification.getId());

        } catch (Exception e) {
            log.error("Failed to push notification {} to queue: {}", notification.getId(), e.getMessage());
            notification.setStatus(NotificationStatus.FAILED);
            notification.setErrorMessage("Failed to enqueue: " + e.getMessage());
            repository.save(notification);
        }

        return toResponse(notification);
    }

    public NotificationResponse getById(Long id) {
        Notification notification = repository.findById(id)
                .orElseThrow(() -> new RuntimeException("Notification not found with id: " + id));
        return toResponse(notification);
    }

    public List<NotificationResponse> getByStatus(NotificationStatus status) {
        return repository.findByStatus(status)
                .stream()
                .map(this::toResponse)
                .collect(Collectors.toList());
    }

    public List<NotificationResponse> getAll() {
        return repository.findAll()
                .stream()
                .map(this::toResponse)
                .collect(Collectors.toList());
    }

    private NotificationResponse toResponse(Notification n) {
        return NotificationResponse.builder()
                .id(n.getId())
                .recipient(n.getRecipient())
                .subject(n.getSubject())
                .status(n.getStatus())
                .retryCount(n.getRetryCount())
                .createdAt(n.getCreatedAt())
                .sentAt(n.getSentAt())
                .errorMessage(n.getErrorMessage())
                .build();
    }
}
