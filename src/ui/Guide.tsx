// FM8 to FS1R, by Wouter van Nifterick
import { useEffect, useRef, useState, type ReactNode } from "react";

import { CONVERTED_BY } from "../core/pack";

import browser from "./fsvr-browser.webp";
import { isCounted, leaveOut } from "./count";

export const SOURCE = "https://github.com/WouterVanNifterick/fm8-to-fs1r";

export function Guide({ open, onClose }: { open: boolean; onClose(): void }): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const [counted, setCounted] = useState(isCounted);
  useEffect(() => {
    if (open && !dialog.current!.open) dialog.current!.showModal();
    if (!open) dialog.current!.close();
  }, [open]);
  return (
    <dialog ref={dialog} className="guide" aria-labelledby="guide-title" onClose={onClose} onClick={({ target }) => { if (target === dialog.current) onClose(); }}>
      <div className="page">
        <header>
          <h2 id="guide-title">Guide</h2>
          <button type="button" onClick={onClose}>Close</button>
        </header>
        <section>
          <h3>Open the pack in FSVR</h3>
          <p>Drag the .synpack from your downloads onto the FSVR window. It shows up as a new bank in the browser. Click a preset to load it.</p>
          <figure>
            <img src={browser} width={1514} height={923} alt="FSVR's browser with the bank FM8 Examples open: six performances, their designer and tags" loading="lazy" />
          </figure>
          <p>FSVR 0.8.5 and older can't open packs. Get the <a href="https://github.com/musicastudio/FSVR/releases/tag/nightly">nightly build</a> until the next release is out.</p>
        </section>
        <section>
          <h3>Play it here</h3>
          <p>Converted patches play in the page itself, with the FS1R sound of FSVR. Click the keys, or use your computer keyboard: A to L are the white keys, the row above has the black ones, and Z and X go an octave down or up. A MIDI keyboard works too, once you allow MIDI in the browser. The space bar plays a phrase that suits the sound.</p>
          <p><b>Compare</b> plays one note as FM8 has it and then the same note on the FS1R, both without effects and equally loud. It is the note in the drawings. The FM8 sound comes from the converter's own calculation, not from FM8 itself.</p>
          <p>The knobs on the FS1R's front work while you play, and so do those of a real FS1R with the converted patch: FM makes it brighter or darker, Formant moves noise and formants where a patch has them. Turning them here doesn't change the patch you download.</p>
        </section>
        <section>
          <h3>Play it on a real FS1R</h3>
          <p>Connect the FS1R's MIDI IN and MIDI OUT to your computer. The page looks for it when it opens and plays on it when it is there. <b>This page</b> at the bottom switches back to the sound of the page. The first time you play a patch it is sent, which takes a moment. Until it has arrived, you hear the page. With <b>Send on select</b> on, each patch you select is sent at once. With it off, every row in the list has a <b>Send</b> button when you point at it. Program changes from your keyboard are left out, so the patch stays.</p>
          <p>A sent patch replaces the one you are playing or editing on the FS1R. Nothing stored in its memory changes. To keep the patch, store it on the FS1R.</p>
          <p>This needs Chrome, Edge or Firefox. On Windows, close other programs that use the same MIDI port.</p>
          <p>You can also send them with FSVR. Load a preset there, choose <b>Save &gt; Export to FS1R SysEx</b>, and send that file with a SysEx program such as MIDI-OX or SysEx Librarian.</p>
        </section>
        <section>
          <h3>What gets converted</h3>
          <ul>
            <li>Operators, matrix, ratios and waveforms</li>
            <li>Envelopes, key scaling and velocity</li>
            <li>The noise and filter operators, X and Z</li>
            <li>LFOs, pitch envelope, unison and portamento</li>
            <li>Mod wheel, breath, aftertouch and the other controllers</li>
            <li>Effects, with the nearest ones the FS1R has</li>
          </ul>
          <p>An FM8 sound can use any routing between its operators. The FS1R has 88 fixed algorithms of eight operators. If a sound doesn't fit in one, it is spread over up to four parts. The arpeggiator is left out, because the FS1R has none.</p>
        </section>
        <section>
          <h3>The drawings</h3>
          <p>Blue is FM8, green is the FS1R. Each operator of FM8 has one colour, also where it ended up in the FS1R's algorithm. Spectrum, loudness and envelopes show one note, a C held for almost two seconds, without effects.</p>
          <p>The dB figure says how different the two sound on average. Lower is closer.</p>
          <p>The buttons on the FS1R's front work too. <b>Value</b> goes through the list, <b>Part</b> through the parts, <b>Play</b> plays and <b>Enter</b> sends the patch to your FS1R.</p>
        </section>
        <section>
          <h3>Best or Quick</h3>
          <p>Best makes several versions of a preset, plays them next to the FM8 sound and keeps the closest one. That takes about half a minute. Quick makes one version in a few seconds. Fine for a first listen, but further from the original.</p>
          <p>Presets marked Approximate use something the FS1R can't do the same way. Open <b>What differs</b> to see what.</p>
        </section>
        <section>
          <h3>Files that don't work</h3>
          <p>FM7 files and SysEx can't be read. Open them in FM8 and save them as .nfm8 first. FM8 presets that only process outside sound have nothing to convert.</p>
        </section>
        <section>
          <h3>Your files</h3>
          <p>The conversion runs on your own computer, in the browser. No presets are uploaded.</p>
        </section>
        <section>
          <h3>What this page counts</h3>
          <p>To see how the page is used, it adds these to totals for each day:</p>
          <ul>
            <li>Visits, the site and country they come from, and whether it's Windows, a Mac, Linux or a phone</li>
            <li>Whether it's a first visit, one of the first five, or a later one</li>
            <li>How many presets are added, converted or downloaded, how many fail, where they come from and the quality</li>
            <li>Whether sounds are played, or sent to an FS1R</li>
            <li>Your answer after a download, if you give one</li>
          </ul>
          <p>There are no cookies, and your address, your files and their names aren't kept. Your browser remembers how often you came, and only tells which of those three it is.</p>
          <p>{counted ? <button type="button" className="link" id="leave-out" onClick={() => { leaveOut(); setCounted(false); }}>Don't count me</button> : "You aren't counted in this browser."}</p>
        </section>
        <section className="small">
          <h3>About</h3>
          <p>Made by {CONVERTED_BY}. The FS1R sound comes from <a href="https://github.com/musicastudio/FSVR">FSVR</a> by musica.studio. The <a href={SOURCE}>source code</a> is free software under the GPL-3.0.</p>
          <p>Not made or endorsed by Native Instruments or Yamaha. FM8 is a trademark of Native Instruments, FS1R of Yamaha. Only share converted packs if the presets are yours to share.</p>
        </section>
      </div>
    </dialog>
  );
}
