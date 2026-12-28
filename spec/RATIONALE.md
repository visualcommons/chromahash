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
closer in colour than a WebP *file* on photographs, by 0.94 ΔE00 at 32 px
[0.80, 1.09], and no different on graphics
([everyday](../experiments/everyday/Experiment.pkl)). The tiers differ in how
often the main shapes survive: they were lost in 18, 6 and 0 of its 160 pictures
(95% intervals 7–17%, 1–8% and 0–2.3%).

**Tier 2 is a finer blur for photographs.** It doesn't show what a picture is of,
and its lead over WebP is mostly WebP's container. Against a JPEG without headers
it is level on photographs and behind on graphics, by 0.63 [0.33, 0.93]
([headerless](../experiments/headerless/Experiment.pkl)). It stays because it keeps
shapes that tier 1 loses, decodes without an image codec, stores transparency and
gives the same pixels everywhere. An application that has a JPEG decoder and wants
sharper edges can pack its own headerless JPEG files instead.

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
uses only integers, so every language sorts the same way.

**No favoured direction at tiers 1 and 2.** Putting diagonal detail later gained
a little on scores (archive §11.5), but with many waves it drew busy pictures as
plaid. A person comparing them blind preferred the plain order at both tiers: 6
times against 0 at tier 1 (sign test, p = 0.03) and 18 against 6 at tier 2, where
it was also softer (p = 0.02). At tier 0 they saw no difference in 18 of 20
pictures, so it keeps the old one ([look](../experiments/look/Experiment.pkl)).

**Average light, down to the size a hash decodes to.** The eye averages light
when detail is too small to see, so the encoder does too, before converting to
OKLAB. Averaging OKLAB values instead, as earlier versions did, made contrasty
pictures too dark. It is also much faster, since all later work is on a small
grid.
*This reverses an earlier result.* Shrinking first used to cost quality (archive
§13.11), but that was judged at full size, where detail no hash can hold decides
the score.

**Drop what a render can't show.** Frequencies above a small render's limit are
left out, which stops very thin pictures and small caps from aliasing.

**The encoder removes false detail, not the decoder.** A few frequencies can't
draw a sharp edge without ripples around it, and rounding the codes adds tints.
Fading the finest waves hides both but blurs everything (archive §12). So the
encoder decodes its own attempt, finds colours that are nowhere near in the
picture, and corrects for them. The pictures that need it pay a little
sharpness, the others almost none, and decoders stay simple.
Tier 2's finest waves are also halved: they drew more harshness than shape,
and the softer version won the same blind comparison. It costs about 5% more
measured colour error.
*Tried:* fading alone, which blurred more for less; correcting all of
the error in colour too, which brought ripples back. Also making the decode give
off exactly as much light as the picture, which turned dark backgrounds grey.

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
coefficients at lower precision beat fewer at higher. At tier 2, 140 or 172
waves of 4 bits showed a little more shape than 104 of 5, but lost the blind
comparison.

**With transparency, colour detail pays for opacity.** The outline is most of
what a cut-out shows, and transparent areas have no colour to store. This was
the largest single gain for cut-outs (archive §11.3).

**Transparent pixels take the mean colour** before the transform, so an outline
does not leak into the colour channels.

**Opacity is allowed to overshoot.** It is clamped at 0 and 1, so larger
amplitudes give a sharper outline and the excess is never seen.

**Not adopted:** predicting colour detail from lightness, whose stored gain cost
more than it saved (archive §7.10, §13.14); vector quantization, which needs
large tables in every decoder; dither, which would make output less predictable
for something that is shown blurred.

## Related work

The idea is old, and most of the parts are too. What is different here is given
for each.

- **[Facebook's preview photos][fb]** (2015) are JPEG files of at most 42 px and
  about 200 bytes. The headers, the same for every picture, ship with the app, and
  3 bytes give the version and size. The app blurs the result. ChromaHash is
  smaller, needs no JPEG decoder and gives the same pixels on every platform. This
  is the approach that [headerless](../experiments/headerless/Experiment.pkl)
  tests, with fewer bytes.
- **[BlurHash][bh]** stores a cosine transform of linear RGB as text. The caller
  picks the number of waves, and the shape and opacity are not stored. ChromaHash
  works in OKLAB, picks the waves from the shape, and stores both.
- **[ThumbHash][th]** is the closest relative: one cosine transform, a lightness
  and two colour channels, the shape and opacity, in about 21 bytes. ChromaHash took
  that design further, with a perceptual colour space, wide gamuts, finer codes, a
  fixed length per tier and an encoder that looks for its own mistakes. On the
  everyday pictures ThumbHash invented a colour in 20 of 160 (8–19%) and BlurHash
  in 44 (21–35%), and ChromaHash in none. It was built to avoid exactly that, and
  its default uses more bytes ([rivals](../experiments/rivals/Experiment.pkl)).
- **[SQIP][sqip]** draws a picture as a few SVG shapes, in 800 to 1000 bytes. That
  is another size class, and it wasn't compared.
- **Small WebP or AVIF files** work wherever the format does and win with a few
  hundred bytes ([large-tiers](../experiments/large-tiers/Experiment.pkl)).

[fb]: https://engineering.fb.com/2015/08/06/android/the-technology-behind-preview-photos/
[bh]: https://github.com/woltapp/blurhash/blob/master/Algorithm.md
[th]: https://evanw.github.io/thumbhash/
[sqip]: https://github.com/axe312ger/sqip

## How quality is judged

- **Scores compare formats and catch failures.** A placeholder conveys colour and
  layout, so both pictures are averaged down before comparing with CIEDE2000.
- **A person decides how it looks.** None of six scores named the preferred
  placeholder more often than guessing would
  ([look](../experiments/look/Experiment.pkl)).
- **False detail counts against a format.** A blurry preview is expected. One
  with halos or ripples that are not in the picture is wrong.
- **Rivals get the same number of bytes.**
- **The criteria are fixed first,** then applied once to pictures nobody has
  tuned on. Photographs and graphics must each pass, and a result that turns on
  one picture is not a result.

SSIMULACRA2 and Butteraugli are reported but don't decide: they were built for
much better pictures than these.

## What the evidence doesn't show

- **How other people see it.** One person compared the looks, on large monitors in
  a well-lit room, using tuning pictures. Other people, a phone or a dark room
  might lead to different choices.
- **That faults never happen.** None in 160 pictures leaves room for a true rate of
  up to 2.3%, 3.2% for photographs alone (112) and 7.4% for graphics (48).
- **An independent measure of faults.** The test for invented colour and ripples
  follows the same idea as the encoder's own check. It can miss a fault that the
  encoder also misses.
- **A fresh test against headerless files.** Its pictures had been read once
  before, for the test against WebP. The format was not tuned on them in between.
- **Speed.** No figure has been taken on quiet hardware
  ([#198](https://github.com/visualcommons/chromahash/issues/198)).
- **Independent agreement between languages.** Most packages share one Rust core,
  so they agree by construction. The independent checks are
  [`reference.py`](reference.py) for the whole format and the TypeScript decoder.
- **Recognisable pictures.** At 108 bytes one person recognised the subject in 11
  of 39 pictures (15–45%), seen beside the original. No version tried did better.
