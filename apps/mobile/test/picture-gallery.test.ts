import { expect, test } from "bun:test";
import { artifactRefs } from "@agenteschat/client/lib/artifacts";
import { createFakeApi, ORG_ID, seedState } from "../../web/test/fake-api";
import { SHOTS } from "../pictures/screens";
import { DM_ADA_ID, swapped, WORLDS } from "../pictures/worlds";
import { decodeFileList, fileInfo } from "../src/features/files/logic";

test("the viewer shot opens the DM's pictures in order, starting on a long generated filename", async () => {
  const shot = SHOTS.find((s) => s.world === "gallery" && s.path.startsWith("/images?"));
  const world = WORLDS.gallery;
  if (!shot || !world?.made) throw new Error("Missing gallery shot or uploads");
  const params = new URL(shot.path, "https://example.com").searchParams;
  const pages = decodeFileList(params.get("files") ?? undefined);
  const seed = seedState();
  const api = createFakeApi(world.state?.(seed) ?? seed);
  const ids = new Map(Object.entries(await world.made(api)));
  const files = swapped(pages, ids);
  const messages = await api.chat.messages(ORG_ID, DM_ADA_ID);
  expect(files.length).toBeGreaterThan(1);
  expect(files.map(({ id, version }) => ({ id, version }))).toEqual(artifactRefs(messages.at(-1)?.meta));
  const names = [];
  for (const { id, version, view } of files) {
    const file = fileInfo(await api.artifacts.get(ORG_ID, id, version));
    expect(view).toBe("image");
    expect(file.view).toBe(view);
    names.push(file.name);
  }
  expect(names[Number(params.get("at"))]).toMatch(/^image-\d{14}-\d+\.png$/);
});
