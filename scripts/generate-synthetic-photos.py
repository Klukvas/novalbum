"""Generate a synthetic wedding set. No real people: every frame is produced by
SDXL base 1.0 + SDXL-Lightning 4-step UNet (both CreativeML OpenRAIL++-M).
Usage: python generate-synthetic-photos.py OUT_DIR [name ...]"""
import sys, time, torch
from pathlib import Path
from diffusers import StableDiffusionXLPipeline, UNet2DConditionModel, EulerDiscreteScheduler, AutoencoderKL
from huggingface_hub import hf_hub_download
from safetensors.torch import load_file

BASE = "stabilityai/stable-diffusion-xl-base-1.0"
B = "adult bride in her thirties, dark brown hair in a low bun, minimal silk wedding dress"
G = "adult groom in his thirties, short dark hair and beard, navy suit"
L, P, SQ = (1216, 832), (832, 1216), (1024, 1024)
STYLE = ", editorial wedding photography, 35mm film, Kodak Portra 400, natural light, muted warm tones, fine grain"
SHOTS = [
 ("cover", L, f"wide shot of {B} and {G} walking away hand in hand through tall dry grass at dusk, seen from behind, hills"),
 ("cover-p", P, f"{B} and {G} embracing under a large linen veil blowing in the wind, late sun, field"),
 ("couple-wall", P, f"{B} and {G} standing against a sunlit limestone wall, hard shadows of leaves, full body"),
 ("veil", P, f"close portrait of {B} under a sheer veil, eyes closed, soft window light"),
 ("groom", P, f"half body portrait of {G} looking away by a window, soft side light"),
 ("dance", L, f"{B} and {G} first dance at night, string lights bokeh, motion blur"),
 ("dance-bw", L, "black and white photo of one laughing bride in silk dress spinning on an empty dance floor, direct flash, dark background"),
 ("kiss", L, "two people only, bride in ivory silk dress and bearded groom in navy suit, foreheads touching, side profile, golden backlight, plain field background"),
 ("stairs", P, f"{B} walking down a stone staircase of an old manor, long train, seen from above"),
 ("back-dress", P, "back of a silk wedding dress with small covered buttons, close detail, window light"),
 ("bouquet", P, "wedding bouquet of white ranunculus and dried grasses on a linen chair"),
 ("rings", L, "two plain gold wedding rings on a folded linen ribbon, macro, soft shadow"),
 ("table", L, "long outdoor wedding dinner table, linen, taper candles, olive branches, evening light, empty chairs"),
 ("table-detail", P, "wedding place setting, ceramic plate, linen napkin, small pear, taper candle, top view"),
 ("candles", P, "taper candles burning on a dark wooden table, wine glasses, night, shallow depth of field"),
 ("cake", P, "simple white wedding cake with fresh figs on a stone pedestal, plain plaster wall"),
 ("arch", L, "outdoor ceremony place, wooden chairs in rows on grass, simple floral arch, hills behind, morning haze"),
 ("manor", L, "old stone manor with green shutters in late summer, gravel drive, cypress trees"),
 ("shoes", L, "ivory satin wedding shoes on a wooden floor, strip of sunlight"),
 ("dress", P, "silk wedding dress hanging in a tall window of an old room, sheer curtains"),
 ("glasses", L, "adult guests hands clinking champagne coupes over dinner table, candlelight, flash"),
 ("guests-walk", L, "group of elegantly dressed adult wedding guests walking on a gravel path, seen from behind, afternoon"),
 ("toast", L, "adult wedding guests laughing at a long dinner table outdoors at dusk, candid"),
 ("confetti", L, f"{B} and {G} walking through white petals thrown by adult guests, joyful, motion"),
 ("friends", P, "three adult women friends in dark green dresses laughing together at a garden wedding, candid"),
 ("friends-men", L, "four adult men in dark suits joking on stone steps, candid, afternoon sun"),
 ("hands", L, "close-up of a hand with a thin gold wedding ring resting on ivory silk dress fabric, soft window light"),
 ("car", L, f"{B} and {G} in the back seat of a vintage car seen through the window, reflections"),
 ("field", L, "misty hills with dry grass at sunrise, single tree, quiet landscape"),
 ("musician", P, "adult cellist playing at an outdoor ceremony, close on hands and bow"),
 ("flash-party", P, "phone snapshot of adult friends dancing at a wedding party, hard flash, dark background, slightly tilted"),
 ("phone-table", P, "casual phone photo of a candlelit wedding dinner table from a guest seat, wine glass in front"),
 ("phone-couple", P, f"casual phone snapshot of {B} and {G} cutting a cake, warm indoor light, seen between guests"),
 ("sparklers", L, "adult wedding guests holding sparklers at night, long exposure, warm glow"),
 ("selfie-a", P, "adult woman in her thirties with short auburn hair and gold earrings, wedding guest in a dark green dress, close portrait looking at camera, plain wall"),
 ("found-1", L, "adult woman with short auburn hair and gold earrings in a dark green dress laughing at a candlelit table"),
 ("found-2", P, "adult woman with short auburn hair and gold earrings in a dark green dress leaning on a stone wall in a garden, half body"),
 ("found-3", P, "adult woman with short auburn hair and gold earrings in a dark green dress dancing at night, flash photo"),
 ("found-4", L, "adult woman with short auburn hair and gold earrings in a dark green dress, alone, laughing with eyes closed, sunlit garden, profile, wedding afternoon"),
 ("found-5", P, "adult woman with short auburn hair and gold earrings in a dark green dress walking down stone steps outdoors, full body, afternoon sun"),
 ("found-6", L, "adult woman with short auburn hair and gold earrings in a dark green dress sitting on a wooden chair in a row at an outdoor ceremony, half body"),
 ("found-7", P, "adult woman with short auburn hair and gold earrings in a dark green dress seen from the side at a window of an old manor, soft light"),
]

def main():
    out = Path(sys.argv[1]); only = set(sys.argv[2:]); dt = torch.bfloat16
    unet = UNet2DConditionModel.from_config(UNet2DConditionModel.load_config(BASE, subfolder="unet")).to(dt)
    unet.load_state_dict(load_file(hf_hub_download("ByteDance/SDXL-Lightning", "sdxl_lightning_4step_unet.safetensors")))
    vae = AutoencoderKL.from_pretrained("madebyollin/sdxl-vae-fp16-fix", torch_dtype=dt)
    pipe = StableDiffusionXLPipeline.from_pretrained(BASE, unet=unet, vae=vae, torch_dtype=dt, variant="fp16", use_safetensors=True)
    pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
    pipe.unet.to(memory_format=torch.channels_last); pipe.set_progress_bar_config(disable=True)
    for i, (name, (w, h), prompt) in enumerate(SHOTS):
        f = out / f"{name}.jpg"
        if (only and name not in only) or (f.exists() and not only): continue
        t = time.time()
        seed = 1000 + i + (int(t) % 9999 if only else 0)
        img = pipe(prompt + STYLE, num_inference_steps=4, guidance_scale=0, width=w, height=h,
                   generator=torch.Generator().manual_seed(seed)).images[0]
        img.save(f, quality=92); print(name, seed, round(time.time() - t), "s", flush=True)

main()
