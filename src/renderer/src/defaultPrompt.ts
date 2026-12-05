// Эталонный промпт из диалога Acme Freight Co: знак-ромб с маскотом.
export const DEFAULT_PROMPT = `{
  "task": "primary brand logo — highway sign mark with headset",
  "brand_name": "ACME FREIGHT CO",
  "concept": "the brand mark built as a US highway warning sign carrying the silhouette of the co-driver dog on the radio",
  "style": {
    "genre": "road signage, flat vector emblem, sticker design",
    "rendering": "flat vector, solid fills, hard edges, no gradients, no photorealism, no 3D render",
    "linework": "thick uniform dark outlines #101418 around the sign plate and the silhouette; clean geometry, no texture",
    "reference_feel": "US highway warning signage crossed with a bold sticker brand mark"
  },
  "sign": {
    "shape": "a diamond-shaped warning sign plate standing on one corner, with softly rounded corners and a thick cream inner border rule inset from a thick dark outer edge, exactly as US warning signs are constructed",
    "plate_color": "solid primary orange #FF5A2C field, thick dark #101418 outer border, thin cream #F2E6CC inner rule",
    "mounting": "no post, no pole, no ground — the plate floats as a mark"
  },
  "pictogram": {
    "subject": "a bold solid silhouette of a German shepherd head in three-quarter view facing right, wearing a trucker cap, wrap-around sunglasses and a communications headset",
    "base_shape": "a single flat dark #101418 silhouette — no fur texture, no shading, no inner detail lines beyond the knockouts listed below",
    "knockouts": "rendered in cream #F2E6CC as solid knockout shapes inside the dark silhouette: (1) the cap crown and brim, separated from the head by a clean cream gap; (2) the wrap-around sunglasses as one bold cream shape across the eyes; (3) the inner edges of both upright ears; (4) the headset ear cup as a solid cream disc on the near side of the head, sitting below and slightly behind the ear; (5) the boom microphone as a thick cream arm curving forward from the ear cup toward the muzzle, ending in a small cream capsule near the corner of the mouth",
    "headset_rule": "the headband is hidden behind the head and the cap and must NOT be drawn arcing over the cap — only the ear cup, the boom arm and the capsule are visible; the boom arm must be thick enough to survive at small sizes, never a hairline",
    "silhouette_rule": "the shape must remain unmistakably a dog in a cap, shades and headset when reduced to 32 pixels; if any knockout would close up at that size, make it larger rather than finer",
    "clean_rule": "nothing else inside the silhouette — no collar, no jacket, no id card, no patch, no tags, no cable clutter"
  },
  "composition": {
    "layout": "the diamond sign on top, large bold wordmark below, slightly overlapping the lower corner of the diamond",
    "wordmark_text_main": "ACME FREIGHT",
    "wordmark_text_secondary": "CO",
    "wordmark_style": "heavy condensed brush-script sports lettering, slightly slanted upward to the right, cream fill #F2E6CC, thick dark outline, orange drop-shadow offset",
    "secondary_text_style": "bold dark uppercase sans-serif inside an orange ribbon banner with a short dash on each side of the word, under the main wordmark",
    "framing": "nothing behind the sign except the flat background — the diamond must stand alone",
    "alignment": "centered, symmetrical, generous padding"
  },
  "color_palette": {
    "primary_orange": "#FF5A2C",
    "teal": "#2FB5AE",
    "dark_teal_shadow": "#1E7F7A",
    "cream": "#F2E6CC",
    "outline_black": "#101418"
  },
  "background": "solid flat near-black #101418",
  "negative_prompt": "headband over the cap, headband arcing across the head, thin boom arm, hairline details, detailed illustration inside the sign, fur texture, shading inside the pictogram, realistic dog, sign post, pole, ground, grass, road behind, reflective texture, rust, weathering, bullet holes, real state route numbers, real DOT insignia, collar, jacket, id card, badge, photorealistic, 3D, gradients, thin lines, cute cartoon, childish, misspelled text, garbled letters, extra letters, watermark, busy background, existing brand logos"
}`
