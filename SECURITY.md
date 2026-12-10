# Security policy

## Supported versions

BubbleChat is in early development. Only the latest commit on `main` receives security fixes until the first tagged release.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report privately through GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) on this repository ("Security" tab, "Report a vulnerability"). Include the affected version or commit, the steps to reproduce and the impact you observed.

You will get an acknowledgement within 7 days. Once a fix is ready, the advisory is published with credit to the reporter unless you prefer to stay anonymous.

## Scope

In scope: the application in this repository, its Docker image and the embeddable widget. Out of scope: vulnerabilities in third-party services (OpenRouter, hosting providers) and in deployments that change the code or run with an invalid configuration.