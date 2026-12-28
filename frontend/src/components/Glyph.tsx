/**
 * A decorative symbol such as ⚙ or ↺ that screen readers skip, so a button reads
 * "Format" rather than "Format gear". Give `label` when the symbol is the
 * button's only content: it is read in the symbol's place.
 */
export function Glyph({ g, label }: { g: string; label?: string }) {
  return (
    <>
      <span aria-hidden="true">{g}</span>
      {label && <span className="sr-only">{label}</span>}
    </>
  );
}
