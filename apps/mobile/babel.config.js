const { precomputeMessages, lowerTaggedTemplates } = require("@generaltranslation/compiler/babel");

module.exports = function (api) {
  api.cache(true);
  return {
    // GT's plugins run before the preset's compiler. The first hashes each message at build time,
    // which Hermes is slow to do on a phone. The second turns tagged templates into calls: React
    // Compiler skips a component that holds a tagged template with a value in it.
    // Matter's rebrand rewrites copy first, so each hash belongs to the text shown.
    plugins: [
      require("../../matter/mobile-rebrand-babel.cjs"),
      precomputeMessages,
      lowerTaggedTemplates,
    ],
    presets: [["babel-preset-expo", { unstable_transformImportMeta: true }]],
  };
};
