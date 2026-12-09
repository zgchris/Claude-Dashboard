/**
 * Getting your attention when a thread starts needing you: a count in the
 * tab title, an optional desktop notification, and a soft console chime.
 */

let audio: AudioContext | undefined;

/** Two soft tones, like a console's attention signal. Quiet by design. */
export function chime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    const t0 = audio.currentTime + 0.02;
    const tone = (freq: number, at: number) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.05, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
      osc.connect(gain).connect(audio!.destination);
      osc.start(at);
      osc.stop(at + 0.35);
    };
    tone(880, t0);
    tone(1318.5, t0 + 0.14);
  } catch {
    /* audio not available */
  }
}

export function setTitleCount(n: number) {
  document.title = n > 0 ? `(${n}) Mission control` : 'Mission control';
}

export function notificationsSupported(): boolean {
  return typeof Notification !== 'undefined' && window.isSecureContext;
}

export async function askNotificationPermission(): Promise<boolean> {
  if (!notificationsSupported()) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission()) === 'granted';
}

export function notify(title: string, body: string, onClick: () => void) {
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: title, silent: true });
    n.onclick = () => {
      window.focus();
      onClick();
      n.close();
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}
