# On-call runbook: Rotawick platform

This runbook is for the engineer who is on call for the Rotawick platform.

## Rotation

- The rotation is weekly. The shift changes every Monday at 10:00, in the engineering chat
  channel, with a short summary of open incidents.
- The primary on-call engineer carries the pager. A secondary is named in the schedule and
  takes over when the primary does not respond.

## Severity and response times

| Severity | Meaning | Acknowledge within |
|---|---|---|
| SEV1 | Rotawick is down for all customers | 10 minutes |
| SEV2 | A major feature is broken for some customers | 30 minutes |
| SEV3 | Minor problem, workaround exists | next working day |

If a SEV1 page is not acknowledged within 10 minutes, the pager escalates to the secondary.
If a SEV1 is still unresolved after 30 minutes, the engineering manager joins the incident.
During a SEV1 the status page is updated every 30 minutes, even when there is no news.

## First steps for a SEV1

1. Acknowledge the page and open an incident channel named `inc-<date>`.
2. Check the dashboard for the API and the database replica.
3. Reach the servers through the bastion host at 198.51.100.20; direct access from outside
   is blocked.
4. If the API is unresponsive, restart it on api1.example.test with
   `systemctl restart rotawick-api` and watch the error rate for 5 minutes.
5. If the last release caused the problem, follow rollback procedure R-3: redeploy the
   previous tagged release and announce the rollback in the incident channel.

## After the incident

Write a blameless post-incident review within 3 working days. Every review names one
follow-up owner and a due date.
