# Development dependency findings

`pnpm audit --prod` reports no critical, high, moderate, or low advisories. The production gate is unchanged: a critical finding, or a high finding without an approved unexpired exception, still fails CI. This file does not add an exception and does not hide an advisory.

`pnpm audit` across all dependencies reports 1 high, 8 moderate, and 1 low. All of them are development dependencies.

## s3rver

`s3rver` 3.7.1 is a development dependency used by the image tests. It is not part of the production install.

| Advisory | Severity | Package | Path |
| --- | --- | --- | --- |
| GHSA-wm7h-9275-46v2 | high | dicer 0.3.0 | `.>s3rver>busboy>dicer` |
| GHSA-x3cc-x39p-42qx | moderate | fast-xml-parser 3.21.1 | `.>s3rver>fast-xml-parser` |
| GHSA-gh4j-gqv2-49f6 | moderate | fast-xml-parser 3.21.1 | `.>s3rver>fast-xml-parser` |
| GHSA-7cfw-w2rf-f3jc | moderate | fast-xml-parser 3.21.1 | `.>s3rver>fast-xml-parser` |
| GHSA-474x-hrwr-fgx4 | low | fast-xml-parser 3.21.1 | `.>s3rver>fast-xml-parser` |

`dicer` 0.3.0 can crash while parsing a multipart header. `s3rver` reaches it through `busboy`. `fast-xml-parser` 3.21.1 is the release `s3rver` calls. The patched 4.x and 5.x parsers are not compatible with that call, and the lockfile already installs 5.12.1 everywhere else. Replacing `s3rver` is the upgrade that would remove this group. These packages are not in the production dependency tree.

## Test and CLI tooling

| Advisory | Severity | Package | Path |
| --- | --- | --- | --- |
| GHSA-g3hv-75wg-m249 | moderate | minimatch 10.2.6 and 9.0.9 | `.>@nestjs/cli>glob>minimatch` and `.>jest>@jest/core>@jest/transform>babel-plugin-istanbul>test-exclude>glob>minimatch` |
| GHSA-c859-jr93-m5j4 | moderate | minimatch 10.2.6 and 9.0.9 | the same two paths |
| GHSA-3g3m-2fjr-6pw4 | moderate | glob 13.0.6 and 10.5.0 | `.>@nestjs/cli>glob` and the Jest `test-exclude` path |
| GHSA-qxr8-q827-836c | moderate | glob 13.0.6 and 13.0.7 | `.>@nestjs/cli>glob` and `.>jest>@jest/core>@jest/reporters>glob` |
| GHSA-c6wh-w8c3-cv3g | moderate | glob 13.0.6, 13.0.7, and 10.5.0 | the Nest CLI path, the Jest reporters path, and the Jest `test-exclude` path |

These affect the Nest CLI and Jest while running local and CI commands. They are not imported by the production server.
