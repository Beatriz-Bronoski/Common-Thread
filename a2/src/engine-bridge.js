// Private child-process transport for the Python engine. No browser credentials.
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { RelaySession } from './session-relay.js';
export async function runBridge(language, translator) {
const session = new RelaySession({targetLanguages:[language], translator, apiKey:process.env.OPENAI_API_KEY, maxSessionMs:31*60_000});
const send = event => {
  if (!process.stdout.write(JSON.stringify(event)+'\n') && process.stdout.writableLength > 1_000_000) {
    session.abort(new Error('Engine consumer is too slow'));
  }
};
session.subscribe(language, send);
let started = false;
try {
  for await (const line of createInterface({input:process.stdin, crlfDelay:Infinity})) {
    const event = JSON.parse(line);
    if (event.type === 'source.end') break;
    if (!started) { session.startSource(); started = true; }
    session.pushAudio({pcm:Buffer.from(event.pcm_base64,'base64'), t_ms:event.t_ms});
  }
  if (started) await session.endSource();
} catch {
  session.abort(new Error('Engine audio stream failed'));
  send({type:'translation.error',target_language:language,message:'Translation stream failed'});
  process.exitCode=1;
}

}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runBridge(process.argv[2]);
