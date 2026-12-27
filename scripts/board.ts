import { pathToFileURL } from 'node:url';
import { buildBoard, type Board, type BoardRow } from '../src/board';
import { ConfigError } from '../src/errors';
import { createRegistrationApi } from '../src/sent-client';
import { isLoopbackUrl } from '../src/config';

// npm run board: prints the status board of the account behind SENT_DM_API_KEY, in the terminal. It needs only the key, and it only reads: the client it makes cannot write.
//   npm run board                 a table, one line for each market
//   npm run board -- --explain    adds what each status means and what to do next
//   npm run board -- --json       the board as JSON
//   SENT_BASE_URL                 another address, such as the offline mock (npm run mock:sent)
//   BOARD_MAX_PROFILES            how many sender profiles to read, default 50

const pad = (text: string, width: number): string => (text.length >= width ? text : text + ' '.repeat(width - text.length));

export function formatBoard(board: Board, options: { explain?: boolean } = {}): string {
  const rows = board.rows.map((row: BoardRow) => ({
    owner: row.owner,
    market: `${row.country || '--'} ${row.numberType ?? ''}`.trim(),
    status: row.status ?? 'not held',
    stage: row.stage.label,
    waiting: row.stage.waitingOn,
    campaigns: row.campaigns.map((campaign) => campaign.status ?? '?').join(',') || 'none',
    row,
  }));
  const widths = { owner: 28, market: 19, status: 15, stage: 22, waiting: 9 };
  const header = `${pad('Business', widths.owner)}${pad('Market', widths.market)}${pad('Status', widths.status)}${pad('Stage', widths.stage)}${pad('Waiting', widths.waiting)}Campaigns`;
  const lines = [header, '-'.repeat(header.length + 8)];
  for (const entry of rows) {
    lines.push(`${pad(entry.owner.slice(0, widths.owner - 1), widths.owner)}${pad(entry.market, widths.market)}${pad(entry.status, widths.status)}${pad(entry.stage, widths.stage)}${pad(entry.waiting, widths.waiting)}${entry.campaigns}`);
    if (options.explain) {
      lines.push(`    ${entry.row.explanation.headline}. ${entry.row.explanation.meaning}`);
      for (const step of entry.row.explanation.steps) lines.push(`      - ${step}`);
      if (entry.row.reason) lines.push(`    Sent says${entry.row.reasonCode ? ` (${entry.row.reasonCode})` : ''}: ${entry.row.reason}`);
    }
  }
  lines.push('', `${board.rows.length} markets, ${board.profilesRead} sender profiles read${board.truncated ? ` of ${board.profilesTotal ?? 'more'} (raise BOARD_MAX_PROFILES to read more)` : ''}.`);
  return lines.join('\n');
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const apiKey = env.SENT_DM_API_KEY?.trim();
  if (!apiKey) {
    console.error('SENT_DM_API_KEY is not set. Put the key in .env, or run npm run demo to try the console offline.');
    return 1;
  }
  const baseUrl = env.SENT_BASE_URL?.trim() || undefined;
  // The client is read only whatever the address: this command never files or changes a registration.
  const api = createRegistrationApi({ apiKey, baseUrl, allowWrites: false });
  try {
    const board = await buildBoard(api, { maxProfiles: Number(env.BOARD_MAX_PROFILES ?? 50) });
    console.log(argv.includes('--json') ? JSON.stringify(board, null, 2) : formatBoard(board, { explain: argv.includes('--explain') }));
    if (baseUrl && !isLoopbackUrl(baseUrl)) console.error(`Read from ${new URL(baseUrl).origin}.`);
    return 0;
  } catch (error) {
    if (error instanceof ConfigError) console.error(error.message);
    else console.error((error instanceof Error ? error.message : String(error)).split(apiKey).join('[redacted]'));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.argv.slice(2), process.env));
}
