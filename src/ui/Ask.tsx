// FM8 to FS1R, by Wouter van Nifterick
import { useEffect, useRef, type ReactNode } from "react";

export interface Question {
  title: string;
  text: string;
  /** What the button says that does it. */
  yes: string;
  go(): void;
}

/** Asks before something goes away. */
export function Ask({ question, onClose }: { question: Question | null; onClose(): void }): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (question && !dialog.current!.open) {
      dialog.current!.showModal();
      dialog.current!.querySelector<HTMLElement>(".away")?.focus();
    }
    if (!question) dialog.current!.close();
  }, [question]);
  return (
    <dialog ref={dialog} className="ask" aria-labelledby="ask-title" onClose={onClose} onClick={({ target }) => { if (target === dialog.current) onClose(); }}>
      {question && (
        <form onSubmit={(event) => { event.preventDefault(); onClose(); question.go(); }}>
          <h2 id="ask-title">{question.title}</h2>
          <p>{question.text}</p>
          <div>
            <button type="button" className="key" onClick={onClose}>Cancel</button>
            <button className="key away">{question.yes}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
