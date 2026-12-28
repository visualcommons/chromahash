# Comparison tool

Encodes one set of pictures with ChromaHash and other placeholder formats,
scores them all the same way, and writes the scores as JSON. The quality gate and the experiments under
[`experiments/`](../../experiments/) use the same code, and
so does the [website](../../site/), which shows the `everyday` pictures.

## Running it

```sh
mise run install:iqa   # once: builds iqa-cli, which computes most scores
mise run compare       # output/report.json
mise run compare:rd    # quality against size: output/rd-report.json
mise run rd:gate       # has the default tier's quality moved?
mise run test:compare  # the tool's own tests
mise run selftest:iqa  # does iqa-cli still measure what it did?
```

## Pictures

`fixtures/pins/*.json` lists every downloaded picture with its source and
SHA-256 digest. A download that does not match is refused.

| Set | Pictures | In `mise run compare` as |
|---|---|---|
| `photo` | 39 photographs | photographs |
| `kodak` | 24 Kodak test photographs | photographs |
| `alpha` | 23 cut-outs with transparency | cut-outs |
| `graphic` | 16 screenshots, charts, logos and drawings | graphics |
| `sealed4` | 72 photographs and 72 graphics that decided the tiers | not scored there |
| `everyday` | 224 photographs and 96 graphics like those in ordinary photo libraries, half of them sealed until the test in `experiments/everyday` | not scored there: on the website |
| generated | gradients, solid colours, odd shapes, wide gamuts | synthetic tests |

The synthetic pictures show what a format can represent. **Don't rank formats by
them.** Adding or removing a picture changes every average, so record the gate's
baseline again in the same change (`mise run rd:gate:update`).

## Scores

| Score | Better | Says |
|---|---|---|
| **ΔE00** (main) | lower | How different the colours look |
| SSIMULACRA2, MS-SSIM, PSNR-HVS-M | higher | How similar the structure is |
| Butteraugli, DSSIM | lower | How visible the differences are |
| PSNR | higher | Reference only |
| Ringing | lower | Halos: colours outside the range found nearby in the original |
| Spurious detail | lower | Ripples and stripes the original does not have |
| Aspect error | lower | How far the page moves when the real picture loads |

`iqa-cli` computes the first seven scores and this tool computes the rest. The
general-purpose scores are meant for pictures of much higher quality than a
placeholder, so no decision here rests on them alone. Ringing and spurious
detail compare only between decodes of the same size.
