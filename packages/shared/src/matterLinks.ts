export const MATTER_REPOSITORY_OWNER = "current";
export const MATTER_REPOSITORY_NAME = "matter";
export const MATTER_REPOSITORY = `${MATTER_REPOSITORY_OWNER}/${MATTER_REPOSITORY_NAME}`;
/** @public Used by matter/linkRules.ts, which Knip does not scan. */
export const MATTER_REPOSITORY_URL = `https://github.com/${MATTER_REPOSITORY}`;
export const MATTER_RELEASES_URL = `${MATTER_REPOSITORY_URL}/releases`;
/** Where people report bugs in Matter. */
export const MATTER_ISSUES_URL = `${MATTER_REPOSITORY_URL}/issues`;
export const MATTER_NEW_ISSUE_URL = `${MATTER_ISSUES_URL}/new`;
export const MATTER_HOMEBREW_INSTALL_COMMAND = "brew install --cask current/tap/matter";

const MATTER_DOCS_URL = `${MATTER_REPOSITORY_URL}/blob/main/docs`;
export const MATTER_PRIVACY_URL = `${MATTER_DOCS_URL}/features.md#privacy`;
/** @public Used by matter/linkRules.ts. */
export const MATTER_BUILD_GUIDE_URL = `${MATTER_DOCS_URL}/build-from-source.md`;
export const MATTER_MOBILE_GUIDE_URL = `${MATTER_BUILD_GUIDE_URL}#iphone-and-ipad`;
export const MATTER_LINUX_INSTALL_GUIDE_URL = `${MATTER_REPOSITORY_URL}/blob/main/matter/bot-computer/README.md`;
export const MATTER_GOOGLE_GUIDE_URL = `${MATTER_DOCS_URL}/user/matter-connect-google.md`;
/** Pages the phone apps show in a web view without scripts, so none of them may need any. */
export const MATTER_PRIVACY_PAGE_URL = `${MATTER_DOCS_URL}/user/telemetry.md`;
export const MATTER_SECURITY_PAGE_URL = `${MATTER_REPOSITORY_URL}/blob/main/SECURITY.md`;
export const MATTER_LICENSE_PAGE_URL = `https://raw.githubusercontent.com/${MATTER_REPOSITORY}/main/LICENSE`;
