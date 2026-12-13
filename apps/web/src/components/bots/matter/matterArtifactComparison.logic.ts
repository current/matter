import {
  compareArtifactRevisions as compare,
  type ArtifactRevision,
} from "@t3tools/shared/matterArtifactComparison";
import { diffLines } from "diff";

export function compareArtifactRevisions(before: ArtifactRevision, after: ArtifactRevision) {
  return compare(before, after, diffLines);
}
