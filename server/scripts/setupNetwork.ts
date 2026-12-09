import { createInterface } from 'node:readline';
import { hashPasscode, LoginSessions } from '../auth';
import { CONFIG_FILE, loadConfig, saveConfig } from '../config';
import { lanAddresses } from '../tls';

/**
 * Turns network mode on (asking for a passcode) or off.
 *
 *   npm run setup-network          set a passcode and turn network mode on
 *   npm run setup-network -- --off turn network mode off again
 */

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Print the question, then hide what is typed.
      const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
      const write = out._writeToOutput.bind(rl);
      let asked = false;
      out._writeToOutput = (s: string) => {
        if (!asked) {
          write(s);
          asked = true;
        } else if (s.includes('\n') || s.includes('\r')) {
          write('\n');
        }
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const config = loadConfig();
  if (process.argv.includes('--off')) {
    config.network.enabled = false;
    saveConfig(config);
    console.log('\nNetwork mode is off. The dashboard will only answer on this computer (http://localhost).\n');
    return;
  }

  console.log('\nNetwork mode lets other devices on your network (like your phone) open the dashboard.');
  console.log('Anyone with the passcode can read your threads and make Claude work in your projects,');
  console.log('so choose something long. Every device signs in once and stays signed in for 30 days.\n');

  let passcode = '';
  for (;;) {
    passcode = await ask('Passcode (at least 10 characters): ', true);
    if (passcode.length < 10) {
      console.log('That is too short. Use at least 10 characters.\n');
      continue;
    }
    const again = await ask('Type it again: ', true);
    if (again !== passcode) {
      console.log('Those did not match. Try again.\n');
      continue;
    }
    break;
  }

  const hadPasscode = !!config.network.passcodeHash;
  config.network.enabled = true;
  config.network.passcodeHash = hashPasscode(passcode);
  saveConfig(config);
  if (hadPasscode) new LoginSessions().revokeAll();

  console.log(`\nNetwork mode is on. Settings saved to ${CONFIG_FILE}`);
  if (hadPasscode) console.log('The passcode changed, so every device has been signed out.');
  console.log(`\nStart the dashboard with \`npm start\`, then open it from another device at:`);
  for (const ip of lanAddresses()) console.log(`  https://${ip.includes(':') ? `[${ip}]` : ip}:${config.port}`);
  console.log('\nYour browser will warn that it does not recognise the certificate. That is expected:');
  console.log('the dashboard made its own. Accept it once per device.');
  console.log('If your computer has a firewall (Windows asks the first time), allow Node.js on private networks.\n');
}

void main();
