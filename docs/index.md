# Appium NovaWindows2 Driver Documentation

An Appium driver for automating Windows desktop applications through Microsoft's UI Automation framework, backed by a persistent PowerShell session.

## Recommended reading order

### 1. Introduction

Read these first for project context and product-level orientation.

| Page | Description |
|---|---|
| [Index](./01-intro/index.md) | Entry page for the introduction section |
| [Project specification](./01-intro/project-specification.md) | Normative specification for project scope, behavior, and architecture |
| [Project overview](./01-intro/project-overview.md) | Project summary, feature inventory, repository layout, and tests |
| [Overview](./01-intro/overview.md) | What the driver is, why it exists, and a quick architecture sketch |
| [Enterprise focus](./01-intro/enterprise-focus.md) | Why this fork fits enterprise desktop automation |
| [Comparison](./01-intro/comparison.md) | Comparison with upstream, appium-windows-driver, and WinAppDriver |

### 2. API

Read these when you are ready to use the driver directly.

| Page | Description |
|---|---|
| [Capabilities](./02-api/capabilities.md) | Supported capabilities and validation rules |
| [Finding elements](./02-api/finding-elements.md) | Locator strategies, XPath usage, and the UIA condition DSL |
| [Commands](./02-api/commands.md) | W3C commands exposed by the driver |
| [Extensions](./02-api/extensions.md) | windows:* extension commands and the PowerShell escape hatch |
| [Error codes](./02-api/error-codes.md) | Driver-specific error reference |

### 3. Architecture

Read these after the API if you want to understand internals.

| Page | Description |
|---|---|
| [Overview](./03-architecture-core/overview.md) | Three-layer model, flows, and design rationale |
| [Components](./03-architecture-core/components.md) | Walkthrough of the major modules |
| [PowerShell session](./03-architecture-core/powershell-session.md) | Persistent session lifecycle, failure modes, and auto-restart |
| [API inventory](./03-architecture-core/api-inventory.md) | Function-level inventory of the codebase |

### 4. Development

Use these when building, deploying, testing, or reviewing changes.

| Page | Description |
|---|---|
| [Build](./04-dev/build.md) | Clone, install, build, and source layout |
| [Deploy](./04-dev/deploy.md) | Deployment workflow and troubleshooting |
| [Testing](./04-dev/testing.md) | Unit, E2E, and smoke testing guidance |
| [Release process](./04-dev/release-process.md) | Pre-publish checklist and release flow |
| [Design review](./04-dev/design-review-stable.md) | Stability-oriented design review notes |
| [Deep architecture review](./04-dev/deep-architecture-review.md) | Internal review notes |
| [Stable readiness review](./04-dev/stable-readiness-review.md) | Readiness checklist and findings |
| [Phase 2 stable plan](./04-dev/phase-2-stable-plan.md) | Follow-up implementation plan |

### 5. Maintenance

Use these for release history, review tracking, and maintenance records.

| Page | Description |
|---|---|
| [Index](./05-maintenance/index.md) | Release notes and code review records |

### 6. Testing notes

Use these for exploratory testing notes, plans, and defect records.

| Page | Description |
|---|---|
| [Index](./06-testing-notes/index.md) | Test plans, exploratory notes, and defect records |
