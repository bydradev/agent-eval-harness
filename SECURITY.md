# Security policy

## Reporting a vulnerability

GitHub private vulnerability reporting is the only security channel for this
repository. Open the repository's **Security** tab and choose **Report a
vulnerability**. Do not open a public issue for anything exploitable or for
information that would make exploitation easier.

A proof of concept may be included in the private advisory when it is needed
to reproduce and confirm the report, and a suggested fix is welcome there
too. The maintainer reads and answers reports as time allows, best effort,
with no set response time, and keeps the reporter updated in the advisory
until the report is fixed or declined.

## Supported versions

Security fixes land on `main` and ship in the next release. Earlier releases
get no backports.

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
