/**
 * OutcastPaysPage (/pays) - download and run the OutcastPays Installer for PAYDAY 2.
 *
 * The one job here is "get the crew's PAYDAY 2 mods working": download the zip, extract it,
 * double-click, click Install mods. The download is a labeled button at the top; the steps and
 * the answers to "what does it change" and "how do I undo it" follow. Same look as /buddy.
 */
import { Link } from 'react-router-dom';
import { Layout } from '../components/layout/Layout';
import { SEOHead } from '../components/seo/SEOHead';
import { DISCORD_URL } from '../lib/links';
import {
  PAYS_CONTENTS,
  PAYS_DATE,
  PAYS_DOWNLOAD_PATH,
  PAYS_FILE,
  PAYS_HASH_COMMAND,
  PAYS_SHA256,
  PAYS_VERSION,
  VC_RUNTIME_URL,
  formatPaysMegabytes,
  PAYS_BYTES,
} from '../data/outcastPays';
import '../styles/pages/outcast-buddy.css';

export function OutcastPaysPage() {
  return (
    <Layout>
      <SEOHead
        title="OutcastPays Installer"
        description="One-click installer for the crew's PAYDAY 2 mods: SuperBLT and Outcast Big Lobby, for lobbies bigger than four. Windows."
      />
      <main className="buddy">
        <header className="buddy__header">
          <p className="buddy__kicker">Dystopian Outcasts</p>
          <h1 className="buddy__title">OutcastPays Installer</h1>
          <p className="buddy__lead">
            Heisting with the crew in PAYDAY 2? This installer sets up everything you need for our big
            lobbies in one click: the <strong>SuperBLT</strong> mod loader and <strong>Outcast Big Lobby</strong>.
            It finds your PAYDAY 2 folder through Steam or Epic, so there's no copying files by hand.
          </p>
        </header>

        <section className="buddy__get" aria-labelledby="pays-get-title">
          <h2 id="pays-get-title" className="buddy__get-title">
            Get the installer
          </h2>
          <div className="buddy__actions">
            <div className="buddy__action">
              <p className="buddy__action-step">Windows</p>
              <a className="buddy__button" href={PAYS_DOWNLOAD_PATH} download>
                Download OutcastPays Installer
              </a>
              <p className="buddy__action-note">
                {PAYS_FILE}, version {PAYS_VERSION}, {formatPaysMegabytes(PAYS_BYTES)}, released {PAYS_DATE}.
                Everyone in a lobby needs this same version.
              </p>
            </div>
          </div>
          <details className="buddy__check">
            <summary>Check the file you downloaded (optional)</summary>
            <div className="buddy__check-body">
              <p>
                In PowerShell, in your Downloads folder, run <code>{PAYS_HASH_COMMAND}</code>. The hash should be
                (capital or small letters, both are fine):
              </p>
              <p className="buddy__hash">
                <code>{PAYS_SHA256}</code>
              </p>
            </div>
          </details>
        </section>

        <section className="buddy__section" aria-labelledby="pays-install-title">
          <h2 id="pays-install-title">How to install (one time)</h2>
          <ol className="buddy__steps">
            <li>
              <strong>Close PAYDAY 2.</strong>
            </li>
            <li>
              <strong>Extract the zip:</strong> right-click {PAYS_FILE}, choose <strong>Extract All</strong>, then{' '}
              <strong>Extract</strong>. Running it from inside the zip doesn't work.
            </li>
            <li>
              <strong>Open the extracted folder and double-click Run OutcastPays Installer.cmd.</strong>
              <ul>
                <li>
                  If Windows says "Windows protected your PC", click <strong>More info</strong>, then{' '}
                  <strong>Run anyway</strong>.
                </li>
                <li>
                  The window shows the PAYDAY 2 folder it found. If it found none, or the wrong one, click{' '}
                  <strong>Choose folder</strong> and pick the folder that holds PAYDAY2.exe. (In Steam: right-click
                  PAYDAY 2, then Manage, then Browse local files.)
                </li>
              </ul>
            </li>
            <li>
              <strong>Click Install mods.</strong> Every line in the list should then say <code>[OK]</code>. If it says
              the Microsoft C++ runtime is missing, click <strong>Get C++ runtime</strong>, install it, and click{' '}
              <strong>Check again</strong>.
            </li>
            <li>
              <strong>Start PAYDAY 2.</strong> If it asks to download SuperBLT files, say yes and restart the game.{' '}
              <strong>Options</strong>, then <strong>Mod Options</strong>, now lists Outcast Big Lobby. That's it!
            </li>
          </ol>
        </section>

        <section className="buddy__section" aria-labelledby="pays-what-title">
          <h2 id="pays-what-title">What it installs and changes</h2>
          <ul className="buddy__list">
            {PAYS_CONTENTS.map((item) => (
              <li key={item.name}>
                <strong>{item.name}</strong>: {item.what}
              </li>
            ))}
            <li>
              Another Big Lobby mod, or the old BLT loader file IPHLPAPI.dll, is moved out of the way. Two Big Lobby
              mods at once conflict.
            </li>
            <li>SuperBLT keeps its logs for 7 days instead of 1, so a bad session can still be looked at.</li>
          </ul>
          <p>
            Everything it replaces or moves goes to the <strong>OutcastPaysBackup</strong> folder inside your game
            folder, with a file named what-was-done.txt that lists each change. It only looks up where PAYDAY 2 is
            installed and sends nothing anywhere. Your saves and other mods aren't touched.
          </p>
        </section>

        <section className="buddy__section" aria-labelledby="pays-faq-title">
          <h2 id="pays-faq-title">Good to know</h2>
          <dl className="buddy__faq">
            <dt>Hosting a big lobby</dt>
            <dd>
              Only the host sets the size: <strong>Options</strong>, <strong>Mod Options</strong>,{' '}
              <strong>Outcast Big Lobby Options</strong>. It starts at 8 players. Above 12, drops get much more
              likely, because every player connects to every other player.
            </dd>
            <dt>A heist won't start</dt>
            <dd>
              The host's chat names the player it's waiting on after about 20 seconds. Kick that player or have them
              rejoin.
            </dd>
            <dt>Removing it</dt>
            <dd>
              Run the installer again and click <strong>Remove Outcast Big Lobby</strong>. Tick{' '}
              <strong>Also remove SuperBLT</strong> to turn every mod off. Removed files are kept in the backup
              folder.
            </dd>
            <dt>Antivirus removed WSOCK32.dll</dt>
            <dd>
              Restore it from quarantine, add an exception for the PAYDAY 2 folder, and click{' '}
              <strong>Install mods</strong> again.
            </dd>
            <dt>Missing C++ runtime</dt>
            <dd>
              SuperBLT needs Microsoft's free{' '}
              <a href={VC_RUNTIME_URL} target="_blank" rel="noopener noreferrer">
                Visual C++ runtime (x64)
              </a>
              . The installer tells you if it's missing.
            </dd>
            <dt>Steam Deck or Linux</dt>
            <dd>The installer is Windows only for now. Ask on Discord for the manual steps.</dd>
          </dl>
        </section>

        <section className="buddy__section buddy__signoff" aria-labelledby="pays-help-title">
          <h2 id="pays-help-title">Need a hand?</h2>
          <p>
            Ask on{' '}
            <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
              our Discord
            </a>
            . No question is too small.
          </p>
          <p className="buddy__signature">
            Rax
            <br />
            Dystopian Outcasts
          </p>
        </section>

        <footer className="buddy__footer">
          <p className="buddy__credits">
            SuperBLT is by the diesel-modding team (MIT license). Outcast Big Lobby is based on BigLobby3 by
            Polarathene, test1, Znix and the Restoration Mod team, under the GNU AGPL-3.0; its source is the Lua
            inside the zip.
          </p>
          <Link to="/" className="buddy__home">
            Back to the home page
          </Link>
        </footer>
      </main>
    </Layout>
  );
}
