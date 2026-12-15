// publish(video): no-op while POSTING_PROVIDER=none. Buffer support goes here later.
import { videoConfig } from "../../src/server/video/config";
import type { Video } from "../../src/server/video/ledger";

export async function publish(video: Video): Promise<{ posted: false; reason: string }> {
  const provider = videoConfig().postingProvider;
  if (provider === "none") return { posted: false, reason: "POSTING_PROVIDER=none" };
  return { posted: false, reason: `POSTING_PROVIDER=${provider} not implemented (${video.id})` };
}
