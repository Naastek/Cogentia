import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = await createApp();

app.listen(config.port, () => {
  console.info(`Retail Business OS backend listening on ${config.port}`);
});
