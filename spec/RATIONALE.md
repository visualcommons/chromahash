# Why the format is this way

Each section gives a decision, its reason, and what was tried instead. Nothing
here is normative.

Two kinds of evidence are cited:

- **Experiments** in [`../experiments/`](../experiments/), with their criteria,
  data and verdict. These can be checked from this repository.
- **The archive**: the research before 0.8, kept with its data at the tag
  [`archive/v0.8-research`][archive]. Section numbers such as "archive §13.8"
  refer to its [`spec/EXPERIMENTS.md`][exp]. Those results were measured on
  smaller sets of pictures and have not been repeated.

[archive]: https://github.com/visualcommons/chromahash/tree/archive/v0.8-research
[exp]: https://github.com/visualcommons/chromahash/blob/archive/v0.8-research/spec/EXPERIMENTS.md

## Size

**Three tiers, 21 to 108 bytes.** Up to about 48 bytes a WebP file can't exist
at all, because its container alone is that large. At 108 bytes ChromaHash is
closer in colour than WebP on photographs, though not on graphics.

*Removed:* tiers of 411 and 1623 bytes. An ordinary WebP or AVIF thumbnail of the
same size matched or beat them in colour, usually with less false detail
([large-tiers](../experiments/large-tiers/Experiment.pkl)). The arithmetic coder
and the smoothing window existed only for them, and went too.

**32 bytes by default.** It fits a fixed-width column and leaves enough for a
recognisable layout. A variable-length default would save a few bytes at the
cost of storing the length everywhere.

**Tier codes rise with quality**, so `tier <= MAX_TIER` is the whole range
check. The default is therefore 1, not 0, and every binding names it rather than
writing a number.

**The first byte describes the hash.** The length follows from the tier and the
alpha flag, so checking a hash is a table lookup and a hash that passes always
decodes. There is no checksum: damage in transit is the transport's job.

**Tiers are separate, not nested.** Making a small hash the first bytes of a
large one cost more quality than it was worth (archive §13.9). To show a large
hash small, decode it with a size cap.

**No entropy coding.** At these sizes it saves little, and fixed fields keep the
length predictable and the decoder simple (archive §13.8).

## Colour

**OKLAB.** Equal steps look about equally large, hue stays put as lightness
changes, and it needs only two small matrices and a cube root. Its values don't
depend on a gamut, so the hash needn't store one.
*Rejected without a test:* OKLCH, whose hue jumps at 360°; YCbCr, which is not
perceptually even; ICtCp, which needs the PQ curve; XYB, a close relative tuned
for another codec.

**Clip to the output gamut channel by channel.** The gentler methods tried made
vivid colours look washed out.

**One fixed tone map for BT.2020.** Left open, it would break the promise that
every language gives the same bytes.

**Search around the mean colour.** Rounding each channel alone can miss the
closest colour once the decoder has clamped it. Trying the neighbours fixes
saturated colours such as pure blue, and changes nothing in the decoder.

## Shape

**An 8-bit logarithm of the aspect ratio** is accurate to 1.1% and equally so
for wide and tall pictures. Beyond 16:1 it clamps.

**Tier 2 doubles the rounded 32 px size** instead of computing its own. The two
can differ by a pixel, and an encoder and decoder that disagree would garble the
picture.

## Frequencies

**One cosine transform over the whole picture.** Without blocks there are no
block edges to hide.
*Rejected without a test:* wavelets, which have too few levels here to help, and
learned bases, which need trained tables in every decoder.

**The lowest frequencies the picture can hold, in a fixed order.** The order
depends only on the aspect ratio and tier, so nothing about it is stored. It
puts diagonal detail later and vertical detail slightly earlier, a small gain
found by measurement (archive §11.5). It uses only integers, so every language
sorts the same way.

**Encode from the full-size picture.** The transform is itself a clean low-pass
filter, so no resampling method needs standardising. Shrinking first is much
faster but cost quality, most of all in dark photographs (archive §13.11).

**Drop what a render can't show.** Frequencies above a small render's limit are
left out, which stops very thin pictures and small caps from aliasing.

**No smoothing at decode.** A taper removes false detail but loses real detail
with it (archive §12). *This is being looked at again*, because ripples on flat
areas are now treated as a failure rather than a cost.

## Codes

**µ-law companding** gives small coefficients, the common ones, finer steps.
A-law, power curves and trained tables were no better or barely better (archive
§11.6).

**An odd number of levels, so zero is exact.** A flat area decodes perfectly
flat. An earlier version could not store zero and tinted everything slightly.
A wider zero bin added nothing (archive §11.7).

**One scale per channel.** Splitting it by frequency gained too little to pay
for the extra field (archive §11.9).

**Fewer bits at the default tier.** With only 202 bits for detail, more
coefficients at lower precision beat fewer at higher. At tier 2 the balance
tips the other way.

**With transparency, colour detail pays for opacity.** The outline is most of
what a cut-out shows, and transparent areas have no colour to store. This was
the largest single gain for cut-outs (archive §11.3).

**Transparent pixels take the mean colour** before the transform, so an outline
does not leak into the colour channels.

**Not adopted:** predicting colour detail from lightness, whose stored gain cost
more than it saved (archive §7.10, §13.14); vector quantization, which needs
large tables in every decoder; dither, which would make output less predictable
for something that is shown blurred.

## How quality is judged

- **Blurred colour difference decides.** A placeholder conveys colour and
  layout, so both pictures are averaged down before comparing with CIEDE2000.
- **False detail counts against a format.** A blurry preview is expected. One
  with halos or ripples that are not in the picture is wrong.
- **Rivals get the same number of bytes.**
- **The criteria are fixed first,** then applied once to pictures nobody has
  tuned on. Photographs and graphics must each pass, and a result that turns on
  one picture is not a result.

SSIMULACRA2 and Butteraugli are reported but don't decide: they were built for
much better pictures than these.

## Open questions

- No human study has checked that these scores match what people see.
- Both the mean and the transform use OKLAB rather than linear light. That is an
  argument about perception, not a measurement of the mean itself.
- Tier 2 is behind WebP on graphics.
