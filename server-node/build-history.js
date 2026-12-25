// Every saved change to a cube: earlier layouts for stepping back, and a log of who did what.
import { HISTORY } from "./build-rules.js";

export const LOG = 20;

export const saveBuild = async (C, owner, parts, { by, what, at }, history) => {
  const older = history ?? [...(owner.build_history || []), owner.build || []].slice(-HISTORY);
  const log = [...(owner.build_log || []), { at: at.toISOString(), by, what, parts: parts.length }].slice(-LOG);
  await C("players").updateOne({ id: owner.id }, { $set: { build: parts, build_history: older, build_log: log } });
};
