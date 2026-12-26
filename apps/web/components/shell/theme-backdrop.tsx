/** Decorative background for the Fight Milk theme: the owner's images in a fixed, faint collage behind the workspace.
 *  Hidden in every other theme and for reduced-transparency users; never receives pointer events; ignored by
 *  assistive technology. If the server has no images, nothing shows. */
export function ThemeBackdrop() {
  return (
    <div aria-hidden className="k-backdrop">
      <img src="/theme-assets/fightmilk-1.jpg" alt="" loading="lazy" decoding="async" />
      <img src="/theme-assets/fightmilk-3.jpg" alt="" loading="lazy" decoding="async" />
      <img src="/theme-assets/fightmilk-4.webp" alt="" loading="lazy" decoding="async" />
      <img src="/theme-assets/fightmilk-2.jpg" alt="" loading="lazy" decoding="async" />
    </div>
  );
}
