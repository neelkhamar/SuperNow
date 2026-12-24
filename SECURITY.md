# Security policy

## Supported versions

Only the latest release gets security fixes.

## Report a vulnerability

Please do not open a public issue. On this repository's GitHub page, open the **Security** tab and choose **Report a vulnerability**. Only the maintainers can see the report.

Include the SuperNow version, the steps to reproduce the problem, and what an attacker could do with it. Leave out real instance addresses, record data, session tokens and passwords.

## What SuperNow promises

A break in any of these is a security bug:

- The session token stays in memory. It is never logged, stored or shown.
- Requests go only to the ServiceNow instance in the user's own tab.
- Record values are shown as text, never as HTML.
- SuperNow changes nothing on an instance through its own requests, except the session timeout, and only after the user confirms.
- SuperNow never submits a background script.
- No code is loaded from outside the extension.
