// src/documents/sample.js — friendly first-run content.
//
// SAMPLE_DOC doubles as onboarding: it explains, in plain language, how the
// reading window works while being pleasant to actually read.

import { parseText } from "../text/document.js";

const SAMPLE_TEXT = `Welcome to Lexline

Hi there. This is a reading window, and you're looking right at it now. One line stands out clearly while the lines around it fade back a little. That's on purpose — it gives your eyes one clear place to land, so you spend less energy hunting for where you left off.

You can move the window yourself at any time. Press the down arrow or the letter j to move to the next line, and the up arrow or k to go back. Space also moves forward, if that's easier to reach.

Need to jump further? Home takes you to the very first line, End takes you to the last. Page Up and Page Down skip a whole screen at a time, which is handy in a long document.

You can also just click any line directly. The window will jump straight there, no keyboard required.

If your computer has a webcam, there's an optional mode that watches roughly where you're looking and nudges the window forward for you, so your hands stay free. It's entirely opt-in, nothing is saved or sent anywhere, and it's happy to be wrong — a quick tap of any arrow key always takes back control instantly.

If the webcam ever loses track of your eyes, or you look away, Lexline simply pauses the automatic movement rather than guessing. It never fights you for control.

Everything else is adjustable too: text size, spacing between letters and lines, the width of the column, and the color theme, including a warm cream background if pure white feels too harsh.

When you're ready, load your own text or an HTML page using the controls above, and this passage will be replaced. Nothing you open ever leaves your device.

Take your time. There's no clock running, no score, and no rush — just a calmer way to keep your place on the page.`;

export const SAMPLE_DOC = parseText(SAMPLE_TEXT);
SAMPLE_DOC.meta.title = "Welcome to Lexline";
SAMPLE_DOC.meta.source = "sample";
