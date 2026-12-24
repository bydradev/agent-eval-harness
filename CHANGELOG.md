# Changelog

## [0.4.0](https://github.com/bydradev/agent-eval-harness/compare/v0.3.0...v0.4.0) (2026-12-24)


### Features

* add replay and report examples to the example suite ([65d57d3](https://github.com/bydradev/agent-eval-harness/commit/65d57d3fa6292a19cb59ed2b4fe37d56c915c22a)), closes [#43](https://github.com/bydradev/agent-eval-harness/issues/43)

## [0.3.0](https://github.com/bydradev/agent-eval-harness/compare/v0.2.0...v0.3.0) (2026-12-11)


### Features

* combine two run folders into one arm in packets and verdict ([#23](https://github.com/bydradev/agent-eval-harness/issues/23)) ([15146f4](https://github.com/bydradev/agent-eval-harness/commit/15146f4c1e9e4a76b25a96b7aa94bb27bca91652)), closes [#22](https://github.com/bydradev/agent-eval-harness/issues/22)


### Bug Fixes

* redact model names written without their provider prefix ([#27](https://github.com/bydradev/agent-eval-harness/issues/27)) ([001a6ae](https://github.com/bydradev/agent-eval-harness/commit/001a6ae61cfd121a260ecfc8fc99ffd5ddbf7564))

## [0.2.0](https://github.com/bydradev/agent-eval-harness/compare/v0.1.0...v0.2.0) (2026-12-09)


### Features

* add the suite-driven sandboxed eval harness ([#5](https://github.com/bydradev/agent-eval-harness/issues/5)) ([905e1b8](https://github.com/bydradev/agent-eval-harness/commit/905e1b87b4b9fa00b688bb144b40f2f42d9b4752)), closes [#3](https://github.com/bydradev/agent-eval-harness/issues/3)
* check each task's reference fix in the sandbox before a batch ([#14](https://github.com/bydradev/agent-eval-harness/issues/14)) ([a8eeca7](https://github.com/bydradev/agent-eval-harness/commit/a8eeca7dd96a7dd1b5b26df1f3b033374ef4b364))
* run a model at a chosen effort variant ([#13](https://github.com/bydradev/agent-eval-harness/issues/13)) ([74b2e51](https://github.com/bydradev/agent-eval-harness/commit/74b2e51c90b6b4517b56710a2d12d37219968a24))


### Bug Fixes

* decide dependency changes from git's staged copy, never following a symlink ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
* fail a run when the host's listening ports can't be listed ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
* limit each run's sandbox to its own ports and temp folders ([#11](https://github.com/bydradev/agent-eval-harness/issues/11)) ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
* never delete an explicit target folder in make-example-repo.sh ([74b2e51](https://github.com/bydradev/agent-eval-harness/commit/74b2e51c90b6b4517b56710a2d12d37219968a24)), closes [#12](https://github.com/bydradev/agent-eval-harness/issues/12)
* read ignored files from NUL-separated git output ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
* redact the model id each run recorded in grading packets ([74b2e51](https://github.com/bydradev/agent-eval-harness/commit/74b2e51c90b6b4517b56710a2d12d37219968a24))
* refuse encoded provider responses and drop headers named with the key ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
* reject a task whose checks share a name or have a when other than visible or hidden ([a8eeca7](https://github.com/bydradev/agent-eval-harness/commit/a8eeca7dd96a7dd1b5b26df1f3b033374ef4b364))
* report incomplete grading for a model with no grades instead of crashing ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
* require limits.port_block to leave a run at least one port of its own ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782)), closes [#9](https://github.com/bydradev/agent-eval-harness/issues/9)
* stop a check at its time limit even when a leftover process holds its output ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
* stop batch startup cleanly on interrupt, with the browser check's whole process tree ([df0cac7](https://github.com/bydradev/agent-eval-harness/commit/df0cac76e794f2631812739936b6f42b98c3d782))
