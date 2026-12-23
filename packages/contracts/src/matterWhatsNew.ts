import * as Schema from "effect/Schema";

export const MatterWhatsNewPlace = Schema.Literals(["mac", "iphone"]);
export type MatterWhatsNewPlace = typeof MatterWhatsNewPlace.Type;

/** One change a release describes for people, from its `matter/whats-new/<slug>.md`. */
export const MatterWhatsNewEntry = Schema.Struct({
  slug: Schema.String,
  /** The release that brought it, which is also where its pictures are. */
  version: Schema.String,
  title: Schema.String,
  line: Schema.optionalKey(Schema.String),
  where: Schema.Array(MatterWhatsNewPlace),
  main: Schema.optionalKey(Schema.Literal(true)),
  picture: Schema.optionalKey(Schema.Literal(true)),
});
export type MatterWhatsNewEntry = typeof MatterWhatsNewEntry.Type;
