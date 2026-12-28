Always apply the `unslop` skill to responses. At the start of each session, read
and then follow its instructions throughout the session unless given specific
guidelines to deviate.

For implementation, refactoring, and code review, read and apply the `occam-simplify`
skill automatically. Use the simplest complete solution and preserve correctness,
validation, and existing behavior.

## NibiruChain/iac Pull Requests

- Write a descriptive PR body using the `gh-pr` skill. Include this line verbatim:
  - Design: [NibiruChain/iac without HCP Terraform](https://app.notion.com/p/433d2597a03c81d9ace4fb9107489936)
- Request Maxim's review on testnet PRs. A testnet PR is validated when CI is green and live verification or Terraform plan evidence is recorded. Tell Unique when it is validated so Unique can merge it without waiting for Maxim's review. Handle review comments as follow-ups.
