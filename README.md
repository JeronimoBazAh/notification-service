# notification-service

Async email notification system built with a decoupled architecture: a Spring Boot API receives requests, persists them to MySQL, and pushes jobs to a Redis queue. A Node.js worker consumes the queue and sends emails via SMTP — with automatic retries on failure.

## Architecture

```
┌─────────────────┐     ┌──────────────┐     ┌──────────────────┐
│  REST Client    │────▶│  Spring Boot │────▶│  MySQL           │
│  (POST /api/v1/ │     │  API         │     │  (notifications) │
│   notifications)│     │  :8080       │     └──────────────────┘
└─────────────────┘     │              │
                        │              │────▶┌──────────────────┐
                        └──────────────┘     │  Redis Queue     │
                                             │  (BRPOP)         │
                        ┌──────────────┐◀────└──────────────────┘
                        │  Node.js     │
                        │  Worker      │────▶┌──────────────────┐
                        │              │     │  SMTP / MailHog  │
                        └──────────────┘     └──────────────────┘
```

## Why this design?

- **Decoupled by default** — the API never waits for the email to be sent. It enqueues and returns immediately, keeping response times low regardless of SMTP latency.
- **Durable state** — every notification is persisted to MySQL before hitting the queue. If the worker crashes, no jobs are lost.
- **Retry logic** — the worker retries failed sends up to 3 times with a delay between attempts before marking a notification as permanently failed.
- **Observable** — each notification tracks its status (`PENDING → QUEUED → SENT / FAILED`), retry count, and error messages. The API exposes endpoints to query this state at any time.
- **Polyglot** — Spring Boot handles the HTTP layer and persistence (Java's strength); Node.js handles the async worker loop (its natural fit).

## Tech Stack

| Layer | Technology |
|---|---|
| API | Java 17 / Spring Boot 3 |
| Persistence | MySQL 8 + Spring Data JPA |
| Queue | Redis 7 (BRPOP) |
| Worker | Node.js 20 |
| Email | Nodemailer + MailHog (local) |
| Infrastructure | Docker / Docker Compose |

## Getting started

**Requirements:** Docker and Docker Compose installed.

```bash
git clone https://github.com/jeronimobazah/notification-service.git
cd notification-service
docker compose up --build
```

That's it. All services start automatically.

| Service | URL |
|---|---|
| API | http://localhost:8080 |
| MailHog UI (view sent emails) | http://localhost:8025 |
| Health check | http://localhost:8080/actuator/health |

## API Reference

### Enqueue a notification

```http
POST /api/v1/notifications
Content-Type: application/json

{
  "recipient": "user@example.com",
  "subject": "Welcome!",
  "body": "Thanks for signing up."
}
```

**Response `202 Accepted`:**
```json
{
  "id": 1,
  "recipient": "user@example.com",
  "subject": "Welcome!",
  "status": "QUEUED",
  "retryCount": 0,
  "createdAt": "2026-01-15T10:30:00"
}
```

### Check notification status

```http
GET /api/v1/notifications/{id}
```

### List all notifications

```http
GET /api/v1/notifications
GET /api/v1/notifications?status=FAILED
```

**Possible statuses:** `PENDING` `QUEUED` `SENT` `FAILED`

## Try it out

```bash
# Send a notification
curl -X POST http://localhost:8080/api/v1/notifications \
  -H "Content-Type: application/json" \
  -d '{"recipient":"test@example.com","subject":"Hello","body":"This is a test."}'

# Check its status
curl http://localhost:8080/api/v1/notifications/1

# Open MailHog to see the email
open http://localhost:8025
```

## What I'd add for production

- Authentication on the API (API key or JWT)
- Dead-letter queue for permanently failed jobs
- Prometheus metrics + Grafana dashboard
- Rate limiting per sender
- HTML email templates
- Horizontal scaling of the worker (multiple instances, same queue)

## Author

Jeronimo Bazan Ahumada — [linkedin.com/in/jeronimobazanahumada](https://linkedin.com/in/jeronimobazanahumada)
