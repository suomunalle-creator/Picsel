# Test Credentials
No passwords. Guest sessions.
- Browser: type any nickname on the join screen and press Enter. Session is an httpOnly cookie `picsel_session` (not readable from JS, nothing in localStorage).
- API: POST /api/join {"name": "TEST_X"} returns {token, me} and sets the cookie. Either send the cookie or the header `X-Token: <token>`.
- POST /api/leave clears the cookie.
- Rate limit: 30 joins/hour per IP (collection `rate_limits`; delete docs with _id starting `join:` to reset in tests).
- Each new guest gets 3 concierge wall-rescue requests; concierge chat is free.
