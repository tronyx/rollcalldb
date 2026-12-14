# 🤝 Contributing

Thanks for wanting to help! This database fills the gaps in Rollcall's catalog and fixes the values that are wrong in it. You can add a filament or correct one in three ways, from the easiest to the most hands-on.

Found a security vulnerability? Please don't open an issue: see the [security policy](SECURITY.md). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## 🧵 The easy way: from Rollcall

Rollcall checks each filament you own against its catalog, and shows a button on the filament's page:

- **Share this filament**, when the catalog doesn't have it. It opens the **Add a filament** form here, already filled in.
- **Suggest a correction**, when the catalog has it but some of your values are different. It opens the **Correct a filament** form, already filled in with the filament's id and the values that differ.

Then:

1. Check every value against the spool's label, its box or the maker's page. If Rollcall's AI read the label for you, check those values with extra care, because the AI can misread them.
2. Fix or delete anything that's wrong, and fill in anything that's missing.
3. Select **Create**.

The button opens a new browser tab. Rollcall sends nothing by itself, and it never fills in what you paid, your notes, lot numbers or where you bought the spool. You need a GitHub account to send the form.

## 📝 Without Rollcall: the issue forms

[Open the Add a filament form](https://github.com/tronyx/rollcalldb/issues/new?template=add-filament.yml) for a filament that isn't in the catalog, or [the Correct a filament form](https://github.com/tronyx/rollcalldb/issues/new?template=correct-filament.yml) for a wrong value. Leave a box empty when you don't know the value.

### Add a filament

| Field                                       | What to write                                                                                               | Where to find it                                           |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **Brand** (required)                        | The maker, as the maker writes it, such as `Sunlu`.                                                         | The label or the maker's page                              |
| **Material** (required)                     | The material code, such as `PLA`, `PETG`, `ABS`, `TPU` or `PLA-CF`.                                         | The label                                                  |
| **Product line**                            | The name of the product line, without the color, such as `PLA Matte`. Leave it empty if the maker has none. | The label or the maker's page                              |
| **Color name** (required)                   | The color, as the maker names it.                                                                           | The label or the maker's page                              |
| **Color (hex)**                             | One color, as `#` and six digits, such as `#1B1B1B`. Leave it empty for a multi-color filament.             | The maker's page                                           |
| **Colors (hex)**                            | For a multi-color filament: two to eight colors in order, separated by spaces.                              | The maker's page                                           |
| **Multi-color type**                        | `coextruded` (the colors side by side) or `gradient` (one color after another along the length).            | The maker's page                                           |
| **Finish**                                  | Glossy, matte, silk, translucent, sparkle, glow, marble, wood or carbon.                                    | The product name or the maker's page                       |
| **Translucent**, **Glows in the dark**      | Yes or no.                                                                                                  | The maker's page                                           |
| **Density (g/cm³)**                         | A number between 0.8 and 3, such as `1.24`.                                                                 | The maker's page or data sheet                             |
| **Transmission distance (TD)**              | The HueForge TD value, from 0.1 to 100.                                                                     | The maker's page                                           |
| **Nozzle temperature**, **Bed temperature** | The lowest and highest, in °C.                                                                              | The label or box                                           |
| **Print speed**                             | The lowest and highest, in mm/s.                                                                            | The box or the maker's page                                |
| **Drying temperature**, **Drying time**     | In °C (30 to 120) and in minutes (30 to 2880).                                                              | The box or the maker's page                                |
| **Abrasive**                                | Yes if it wears a brass nozzle, as carbon fiber and glow fillers do.                                        | The maker's page                                           |
| **Sizes** (required)                        | One line for each size the filament is sold in. See below.                                                  | The label and the box. Weigh an empty spool for its weight |
| **Maker's product page**                    | An `https://` link to the filament on the maker's website.                                                  | The maker's website                                        |
| **Where the values came from**              | Say if Rollcall's AI read any of the values. Delete it if you copied them yourself.                         |                                                            |

Each line in **Sizes** has these values, in this order, separated by commas:

1. The weight of the filament in g.
2. The diameter in mm: 1.75, 2.85 or 3.
3. The weight of the empty spool in g.
4. The spool material: plastic, cardboard, or none for a refill.
5. Refill: yes or no.
6. The spool size in mm, as outer diameter × width × hub diameter.
7. The barcodes on the box, separated by spaces.

Only the weight and diameter are needed. Leave off the values at the end that you don't know. To skip a value in the middle, leave it empty between two commas. For example, a 1 kg spool with every value, and a 250 g spool with only an empty spool weight and a barcode:

```text
1000, 1.75, 150, cardboard, no, 200×65×53, 6938936716518
250, 1.75, 80, , , , 6938936716525
```

### Correct a filament

| Field                                                                                     | What to write                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Filament id** (required)                                                                | The id Rollcall shows for the filament. See below.                                          |
| **What to change**                                                                        | One change per line, as `field = new value`. Leave it empty for a rename alone. See below.  |
| **Correct brand**, **Correct material**, **Correct product line**, **Correct color name** | Only if the name is wrong. See [Renaming](#renaming). Give at least one change or one name. |
| **Reason** (required)                                                                     | What is wrong, and where the right value comes from.                                        |
| **Evidence link** (required)                                                              | An `https://` link to the maker's page, data sheet or other proof of the right value.       |
| **Photo of the label or box**                                                             | Drag an image in. Needed for a rename if the evidence link isn't on the brand's own site.   |

The **Filament id** says which filament to correct:

- For a filament from OFD, it's the OFD id, a long code such as `151a5ded-33ee-53f9-8bf7-87dbd26cb739`. Rollcall uses it when a filament is in both OFD and SpoolmanDB, too.
- For a filament only in SpoolmanDB, it starts with `spoolmandb:`.
- For a filament added in this repository, it starts with `rollcall:`. For now, you can copy it from the `id` in the [published file](https://tronyx.github.io/rollcalldb/filaments.json), such as `rollcall:data/additions/sunlu/pla-matte-morandi-green.json`.

**What to change** uses Rollcall's field names and units. Write numbers, `true`, `false` and lists such as `[200, 220]` as they are, and text without quotes:

```text
nozzle_temp_c = [200, 220]
drying.time_min = 240
sizes[1000,1.75].empty_spool_g = 180
```

- These fields take `[min, max]`: `nozzle_temp_c`, `bed_temp_c`, `print_speed_mm_s`.
- These take one value: `drying.temp_c`, `drying.time_min`, `density_g_cm3`, `td_value`, `finish`, `translucent`, `glow`, `abrasive`, `discontinued`, `color_hex`, `color_hexes`, `multi_color`.
- To change one size, name it by its weight and diameter, as in `sizes[1000,1.75].empty_spool_g`. A size has `weight_g`, `empty_spool_g`, `spool_material`, `refill`, `spool_dimensions_mm`, `barcodes` and `discontinued`.

A correction keeps the value it replaced. If OFD or SpoolmanDB later changes that value, a weekly check lists the correction, so the maintainer can see whether it's still needed.

### Renaming

A wrong brand, material, product line or color name changes how the filament lines up across the three catalogs, so a rename needs proof. Give one of these:

- An evidence link on the brand's own website. The known sites are in [`data/brands.json`](../data/brands.json). If the brand's site is missing, a pull request can add it.
- A photo of the label or box, in the **Photo** box.

A rename can't make the filament the same as another one in any of the catalogs. The issue and its pull request get the `identity` label.

## 🔨 By pull request

You can also add or change the files yourself. Each filament and each correction is one JSON file:

- An addition goes in `data/additions/<brand>/<product>-<color>.json`.
- A correction to OFD or SpoolmanDB goes in `data/corrections/ofd/<id>.json` or `data/corrections/spoolmandb/<id>.json`, with the id after `spoolmandb:`.
- To correct one of this repository's additions, change its file.

Each name in the path is written in lowercase, with accents taken off, and each run of other characters (spaces, slashes, `+`) becomes one hyphen. With an empty product line, the file is named after the color alone. The checks tell you the right path if yours is wrong.

This is an addition, in `data/additions/sunlu/pla-matte-morandi-green.json`. The field names are the same as in the form, and the [schema](../schema/addition.schema.json) lists them all:

```json
{
  "brand": "Sunlu",
  "material": "PLA",
  "product": "PLA Matte",
  "color": "Morandi Green",
  "color_hex": "#7A8B6F",
  "finish": "matte",
  "translucent": false,
  "glow": false,
  "density_g_cm3": 1.24,
  "td_value": 2.1,
  "nozzle_temp_c": [190, 220],
  "bed_temp_c": [50, 60],
  "print_speed_mm_s": [30, 200],
  "drying": { "temp_c": 50, "time_min": 240 },
  "abrasive": false,
  "discontinued": false,
  "sizes": [
    {
      "weight_g": 1000,
      "diameter_mm": 1.75,
      "empty_spool_g": 150,
      "spool_material": "cardboard",
      "refill": false,
      "spool_dimensions_mm": { "outer": 200, "width": 65, "hub": 53 },
      "barcodes": ["6938936716518"],
      "discontinued": false
    }
  ],
  "source_url": "https://example.com/products/pla-matte",
  "submitted_by": "octocat"
}
```

A correction has `source`, `upstream_id`, `fields` (the changes, with the names from [What to change](#correct-a-filament)), `reason` and `evidence_url`. Add `upstream_value_seen` with the values it replaces, as the catalog has them now. The [schema](../schema/correction.schema.json) has the rest.

To make the change:

1. Fork the repository, then clone your fork:

   ```bash
   git clone https://github.com/<your_name>/rollcalldb.git
   cd rollcalldb
   ```

2. Create a branch from `develop`:

   ```bash
   git checkout -b add-sunlu-pla-matte develop
   ```

3. Add or change the files. Keep each pull request to one change.

4. Run the checks. You need Node 24 or newer:

   ```bash
   npm ci
   npm run check
   npm test
   node scripts/validate.mjs --upstream
   ```

   `npm run check` checks the formatting, the Markdown and each file on its own. If Prettier complains, `npx prettier --write data` fixes the formatting. `node scripts/validate.mjs --upstream` downloads OFD and SpoolmanDB and checks for duplicates and for the records your corrections name.

5. Commit, push, and open a pull request against `develop`:

   ```bash
   git add -A
   git commit -m "Add Sunlu PLA Matte Morandi Green"
   git push origin add-sunlu-pla-matte
   ```

## ✅ What gets accepted

- **Real products.** The filament is sold now, or was sold before. Mark one that's no longer made with `discontinued`.
- **Values from the source.** Every value comes from the label, the box or the maker's page. Leave out a value rather than guess it.
- **No duplicates.** An addition can't match a filament in OFD, in SpoolmanDB or in this repository. Another product line in the same color is a filament of its own: `PLA Matte` and `PLA Silk` in Black are two. A barcode can only be used once. If the filament is there with wrong values, send a correction instead.
- **Nothing personal.** No prices, shops, notes, lot numbers or where you bought it.
- **New materials are fine.** A material code the catalogs don't have yet is allowed. The pull request gets the `new material` label, so the maintainer can check it isn't a typo.

## 🚀 What happens next

1. When you send a form, a GitHub Action checks it.
2. If something is wrong, the Action leaves one comment on your issue saying what to fix. Edit the issue, and it checks again and updates the same comment.
3. If everything is fine, the Action opens a pull request from the branch `submission/<issue number>` into `develop`, with you as co-author. It also starts the full check against OFD and SpoolmanDB, which shows on the pull request as **Check data**.
4. The maintainer reviews the pull request and merges it. That closes your issue.
5. When `develop` is merged into `main`, the [published file](https://tronyx.github.io/rollcalldb/filaments.json) is rebuilt. Rollcall refreshes its catalog every day, so your change reaches Rollcall users within a day of that.

A pull request you open yourself goes through the same checks and review.
