// Rewrites upstream's product names in mobile bundles at Metro time, so the rebrand covers every
// new upstream string without editing (and conflicting with) upstream files.
const CLIENT_SOURCE = /\/(apps\/mobile\/src|packages\/[^/]+\/src)\//;
// Thread lifecycle words follow the web build: upstream's "Archive" reads "Hide", "Settle" reads
// "Archive". Only translated copy (msg/gt arguments, message templates and their plural/select
// branches, <T> text) changes, never keys, values or code in `${…}`.
// A non-literal path keeps the mobile typecheck from following it into the web build's Vite types.
const REBRAND_MODULE = "./rebrand.ts";
const { rebrandCopy, rebrandTerminologyText } = require(REBRAND_MODULE);
const AUTOMATION_MODULE = "./automationTerms.ts";
const { SCHEDULED_TASK_FILE } = require(AUTOMATION_MODULE);
const CHAT_MODULE = "./chatTerms.ts";
const { CHAT_WORDING_FILE, chatWording } = require(CHAT_MODULE);
const I18N_CALLS = new Set(["msg", "gt"]);
const PART_TAGS = new Set(["part", "gtPart"]);
const MESSAGE_TAGS = new Set(["msg", "gt", ...PART_TAGS]);
const BRANCH_HELPERS = new Set(["plural", "select", "ordinal"]);
const PROJECT_CONTEXT = /project/i;
// These keep a real Archive: ZIP files, projects, bots and their rooms (a room's stops its work and
// stays restorable, as on the web), and Aside's own archive on the machine.
const REAL_ARCHIVE_SOURCE =
  /\/(client-runtime\/src\/zip\/|features\/(files|projects)\/|features\/settings\/components\/SettingsEnvironmentFilterHeader\.tsx$|features\/matter\/app\/(aside|bots|botmode|settings\/scheduled)\/|features\/matter\/app\/settings\/kit\/useSettingsScopeMenu\.ts$)/;

const isProjectContext = (options) =>
  options?.type === "ObjectExpression" &&
  options.properties.some(
    (property) =>
      property.type === "ObjectProperty" &&
      (property.key.name ?? property.key.value) === "context" &&
      property.value.type === "StringLiteral" &&
      PROJECT_CONTEXT.test(property.value.value),
  );

// `gt`, `msg`, `part`, or `gt({ … })` / `msg({ … })`: the message's terminology options.
const messageTerminology = (tagged) => {
  const { tag } = tagged.node;
  if (tag.type === "Identifier" && MESSAGE_TAGS.has(tag.name)) {
    if (!PART_TAGS.has(tag.name)) return {};
    const message = tagged.parentPath.findParent(
      (path) => path.isTaggedTemplateExpression() && messageTerminology(path) !== null,
    );
    return message ? messageTerminology(message) : {};
  }
  if (
    tag.type === "CallExpression" &&
    tag.callee.type === "Identifier" &&
    I18N_CALLS.has(tag.callee.name)
  ) {
    return { skipArchiveToHide: isProjectContext(tag.arguments[0]) };
  }
  return null;
};

// A string or untagged template that is a branch of `plural`/`select` inside a message.
const branchTerminology = (path) => {
  const property = path.parentPath;
  if (!property?.isObjectProperty() || property.node.value !== path.node) return null;
  const branches = property.parentPath;
  const call = branches.parentPath;
  if (
    !call?.isCallExpression() ||
    call.node.arguments[1] !== branches.node ||
    call.node.callee.type !== "Identifier" ||
    !BRANCH_HELPERS.has(call.node.callee.name)
  ) {
    return null;
  }
  const template = call.parentPath;
  const tagged = template?.parentPath;
  if (!template?.isTemplateLiteral() || !tagged?.isTaggedTemplateExpression()) return null;
  return messageTerminology(tagged);
};

const terminologyFor = (path) => {
  const call = path.parent;
  if (
    path.node.type === "StringLiteral" &&
    call.type === "CallExpression" &&
    call.arguments[0] === path.node &&
    call.callee.type === "Identifier" &&
    I18N_CALLS.has(call.callee.name)
  ) {
    return {};
  }
  if (path.node.type === "StringLiteral") return branchTerminology(path);
  if (path.node.type === "TemplateElement") {
    const template = path.parentPath;
    const tagged = template.parentPath;
    return tagged.isTaggedTemplateExpression() && tagged.node.quasi === template.node
      ? messageTerminology(tagged)
      : branchTerminology(template);
  }
  const element = path.parentPath?.node;
  if (
    path.node.type === "JSXText" &&
    element?.type === "JSXElement" &&
    element.openingElement.name.type === "JSXIdentifier" &&
    element.openingElement.name.name === "T"
  ) {
    return {};
  }
  return null;
};

const rebrand = (path, text, file) => {
  if (file.isThemePalettes && text === "T3 Chat") return "Rose";
  if (file.isSubscriptionUsageSnapshot && text === "T3") {
    const parent = path.parent;
    if (
      parent?.type === "ObjectProperty" &&
      parent.key?.name === "app" &&
      parent.value === path.node
    ) {
      return "Matter";
    }
  }
  if (file.isThreadRowsPreview) {
    if (text === "t3code") return "matter";
    if (text === "T3") return "M";
  }
  if (file.isAppearancePreviews && text === "t3code ") return "matter ";
  return rebrandCopy(text, { skipServerName: file.skipServerName });
};

const rewrite = (path, text, file) => {
  const terminology = terminologyFor(path);
  const branded = rebrand(path, text, file);
  if (!terminology) return branded;
  return rebrandTerminologyText(file.saysChat ? chatWording(branded) : branded, {
    ...terminology,
    ...(file.keepArchive ? { skipArchiveToHide: true } : null),
    isSettingsNavTitle: file.isSettingsIndex,
    isScheduledTaskFile: file.isScheduledTaskFile,
  });
};

function update(path) {
  const node = path.node;
  const next = rewrite(path, node.value, this);
  if (next === node.value) return;
  node.value = next;
  delete node.extra;
}

// GT's precomputeMessages and lowerTaggedTemplates hash and lower message templates from their
// own `Program` enter, before any node visitor runs, so this rewrites from `Program` enter too and
// must be listed before them: the hash then belongs to the text shown.
const visitor = {
  StringLiteral(path) {
    if (path.parent.type === "ImportDeclaration" || path.parent.type === "ExportAllDeclaration")
      return;
    update.call(this, path);
  },
  JSXText: update,
  TemplateElement(path) {
    const { value } = path.node;
    const raw = rewrite(path, value.raw, this);
    if (raw === value.raw) return;
    value.raw = raw;
    if (value.cooked != null) value.cooked = rewrite(path, value.cooked, this);
  },
};

// A server's error is worded for agents too, so it changes only where a person reads it: the plain
// `error.message` these two functions hand to the app, as matter/rebrand.ts does on the web.
const SHOWN_ERRORS = /\/errors\/translatable\.ts$/;
const SHOWS_MESSAGE = new Set(["errorDisplayMessage", "thrownErrorMessage"]);
const rewordShownErrors = (program, template) => {
  const reword = template.expression("__matterMachineText(MESSAGE)");
  program.traverse({
    FunctionDeclaration(path) {
      if (!SHOWS_MESSAGE.has(path.node.id?.name)) return;
      path.traverse({
        MemberExpression(member) {
          const branch = member.parentPath;
          if (!branch.isConditionalExpression() || member.key === "test") return;
          if (!branch.parentPath.isReturnStatement() || member.node.property.name !== "message")
            return;
          member.replaceWith(reword({ MESSAGE: member.node }));
          member.skip();
        },
      });
    },
  });
  program.unshiftContainer(
    "body",
    template.statement(
      'import { rebrandMachineServerText as __matterMachineText } from "../../../../matter/machineCopy.ts";',
      { sourceType: "module" },
    )(),
  );
};

// The Continue sheet lists projects by name, with a folder only where two share one.
const HANDOFF_PROJECTS = /\/features\/threads\/useHandoffProject\.tsx$/;
const nameHandoffProjects = (program, template) => {
  program.traverse({
    JSXAttribute(path) {
      const value = path.get("value");
      if (path.node.name.name !== "description" || !value.isJSXExpressionContainer()) return;
      if (value.get("expression").toString() !== "candidate.workspaceRoot") return;
      value
        .get("expression")
        .replaceWith(template.expression.ast("__matterProjectFolder(candidate, candidates)"));
      path.skip();
    },
  });
  program.unshiftContainer(
    "body",
    template.statement(
      'import { projectFolderHint as __matterProjectFolder } from "../matter/app/projectFolder";',
      { sourceType: "module" },
    )(),
  );
};

module.exports = function matterMobileRebrand({ template, caller }) {
  // Tests assert upstream's English copy.
  if (process.env.VITEST) return { name: "matter-mobile-rebrand", visitor: {} };
  const android = caller((by) => by?.platform) === "android";

  return {
    name: "matter-mobile-rebrand",
    visitor: {
      Program(program, state) {
        const filename = state.filename?.split("\\").join("/") ?? "";
        if (!CLIENT_SOURCE.test(filename) || filename.includes("/node_modules/")) return;
        if (SHOWN_ERRORS.test(filename)) rewordShownErrors(program, template);
        if (!android && HANDOFF_PROJECTS.test(filename)) nameHandoffProjects(program, template);
        program.traverse(visitor, {
          saysChat: !android && CHAT_WORDING_FILE.test(filename),
          keepArchive: REAL_ARCHIVE_SOURCE.test(filename),
          isScheduledTaskFile: SCHEDULED_TASK_FILE.test(filename),
          skipServerName: /\/errors\/transport\.ts$/.test(filename),
          isThemePalettes: /\/themePalettes\.ts$/.test(filename),
          isSubscriptionUsageSnapshot: /\/subscriptionUsageSnapshot\.ts$/.test(filename),
          isThreadRowsPreview:
            /\/(SettingsThreadRowsRouteScreen\.tsx|threadRowPreviewThreads\.ts)$/.test(filename),
          isSettingsIndex: /\/SettingsRouteScreen\.tsx$/.test(filename),
          isAppearancePreviews: /\/AppearancePreviews\.tsx$/.test(filename),
        });
      },
    },
  };
};
