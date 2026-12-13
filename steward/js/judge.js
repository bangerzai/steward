// The model call behind the release judge (release.js): one headless chat call to the
// Steward page's own AI model, with no tools, outside the chat. It never touches the chat
// history or the chat on the page. site.js builds it from the booted engine.
import { effectiveModel } from "../runtime/model.js";

/**
 * Build the judge for an engine.
 *
 * :param engine: The runtime's engine.
 * :param needsKey: A function (engine) giving true when no AI model is connected.
 * :return: An async function (messages, signal) giving the model's reply text, or null
 *   when there is no engine or no model is connected.
 */
export function makeJudge(engine, needsKey) {
  if (!engine || needsKey(engine)) {
    return null;
  }
  return async (messages, signal) => {
    if (!engine.top?.llm) {
      await engine.loadTop();
    }
    const network = engine.top.network;
    const front = network.getAgentSpec(network.findFrontMan());
    const model = effectiveModel(engine.modelOverride, front?.llm_config?.model_name, network.config?.llm_config?.model_name);
    const origin = new URL(engine.top.base).host;
    const reply = await engine.top.llm.chat({ model, messages, origin, signal });
    return String(reply?.content ?? "");
  };
}
