# Security policy

## Reporting a vulnerability

Use GitHub private vulnerability reporting. On the repository’s security page, choose **Report a vulnerability**. If the option is missing, ask a maintainer for a private channel without sharing details.

Describe the affected version or component, the impact and how to reproduce the problem safely. Omit secrets and personal data. Keep reports out of issues, pull requests, discussions and commits. Coordinate disclosure with the maintainer before publishing any details.

## Supported versions

Security fixes land on `main` and ship in the next release. Earlier releases
get no backports.

## Handling reports

Include a proof of concept in the private advisory only when needed to
reproduce and confirm the report. Suggested fixes are welcome there.
The maintainer provides updates there until the report is fixed or declined,
with no guaranteed response time.

## Scope

The harness runs untrusted code: the model under test acts freely inside a
sandboxed copy of a repository, and the checks run code the model wrote. The
most useful things to report:

- A way for a run, or a check, to read or write outside its own folder,
  beyond what the README's *The sandbox* section allows: the user's home,
  the suite (its tasks, hidden checks or grading key), the harness, another
  run's folder, or anything under `/tmp`.
- A way for a run to learn a provider's API key, or to use the proxy for a
  model, provider route or web host it does not allow.
- A way for a run to reach the network other than through its proxy, or to
  reach another run's ports.
- A way for a run to change its own evidence (the diff, the check results,
  `result.json`) or the hidden tests before they run, other than the gaps
  the README lists under *Gaps*.
- A process a run starts that survives the run's clean-up.

The gaps the README already lists are known; a practical way to exploit one
of them, or a fix, is still welcome.
