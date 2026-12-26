# Strength Tracker

A small, mobile-friendly exercise-card dashboard. It reads exercise names and recorded sets from the Hevy descriptions in Strava's `activities.csv`, starting November 1, 2026. There's no backend, account setup, or build step.

## Publish on GitHub

1. Upload the contents of this folder to `anvesh-pathak/Strength-Tracker`, on the `main` branch. Keep the folder structure, including `.github/workflows`.
2. In the repo, open Settings > Pages. Set Source to GitHub Actions.
3. Open Actions > Test and deploy GitHub Pages. Run the workflow if it hasn't started.
4. After deployment, your site will be at <https://anvesh-pathak.github.io/Strength-Tracker/>.

All asset paths are relative, so this also works as a GitHub Pages project site under another repo name. If you prefer branch-based Pages, publish `main` / `(root)` instead; no compilation is needed.

## What's included

- All 8 Hevy-logged strength sessions from November 2026 onwards, through December 23.
- One card per recorded exercise. A first-time exercise gets a card with its first recorded point; later imports update that same card.
- Exercise graphs for recorded weight, reps, set duration, and distance, where those measurements exist.
- Original set text, including warm-up labels, inside each exercise card. There's no session-history section or workout-summary panel.
- ZIP, CSV, and tracker JSON imports, duplicate detection, and browser storage.
- Layouts for phones, tablets, laptops, and larger screens. Charts resize with their cards.

Only activities typed `Weight Training`, `Strength Training`, or `Weightlifting` are accepted. Generic `Workout` entries, including stretching routines, aren't treated as strength sessions based on their titles.

Upload Strava files and Download data are in the navigation bar. Workouts before November 1, 2026 (UTC) are removed from the starting dataset and ignored on ZIP, CSV, and JSON imports, so uploading your full archive won't bring them back.

The cards hide Banded Ankle Mobility, Boat to V Sit-ups, Dead Bug, Hip Mobility, `L2,4"`, Russian Twist (Weighted), Shoulder Mobility, Shoulder Taps, and Walking Lunge, including after imports. Their original recorded sets stay in the data and backups, so they aren't deleted.

## Import and check workouts

The starting dataset includes all eligible sessions through December 23, 2026. No workouts are held back. The two most recent sessions are already included:

| Date | Strava activity ID |
| --- | --- |
| December 9, 2026 | 21284401525 |
| December 17, 2026 | 21376555246 |

1. Open the site. You'll see 17 exercise cards from the 8 loaded strength sessions. Bench Press (Barbell) ends at 60 kg on December 17.
2. Choose new exports with Upload Strava files in the navigation bar. Recorded exercises update their cards; a first-time exercise gets a new card unless it's excluded above.
3. Reload. Your imports should still be there.
4. Import the same file again. It should add 0 sessions and report duplicates. The [two-session sample CSV](./test-imports/last-two-strength-workouts.csv) can test this; both its sessions are already included.
5. Reset local uploads in the footer returns this browser to the published 8-session dataset, after confirmation.

The 203 MB original archive isn't included in this repo. The ZIP importer reads just its directory and `activities.csv`; it doesn't unpack your photos or other activity files. Re-importing your supplied archive adds 0 sessions and reports 7 duplicates, plus 17 older strength sessions ignored.

## Keep your coach's view up to date

Your earlier strength-only dataset is included in [data/workouts.json](./data/workouts.json), as you approved. Anyone who can open the published site can read it. GitHub Pages doesn't provide private sign-in.

New imports stay on the device that imported them. To publish an update:

1. Click Download data on the site.
2. Replace [data/workouts.json](./data/workouts.json) in GitHub with the downloaded `workouts.json`.
3. Commit the change. The Pages workflow will test and publish it.

Your coach can also import the downloaded JSON into their own browser without waiting for a deployment. No Strava token or GitHub credentials are requested.

## Measurements and file support

Each graph point is the highest actually recorded value for that exercise and measurement in a session. The full sets remain available below the graph. Missing measurements are kept as `null`, not zero. A recorded zero stays zero.

Rep axes don't use decimals; weights can still be fractional.

There are no estimated 1RM values, calculated lifting volumes, training scores, or calorie estimates. Weight is shown in kilograms and distance in metres; pound, foot, and mile entries are converted if supplied. This doesn't change the original set text.

Farmers Walk uses kilograms per hand. The December 2, 9, and 17, 2026 entries are corrected from 40 kg combined to 20 kg per hand, as you confirmed. This also fixes their set text and applies to original ZIP, CSV, and JSON imports; new sessions added with `npm run add-activities` are halved too, since Hevy logs Farmers Walk as both hands combined (December 23: 20, 22.5 and 25 kg per hand). Website uploads don't halve.

The importer handles quoted, multiline CSV descriptions, bodyweight reps, weighted reps, timed sets, and weighted carries. Unknown set formats stay visible as text and produce a warning instead of guessed numbers.

For ZIP uploads, use a current Chrome, Edge, Firefox, or Safari with `DecompressionStream("deflate-raw")` support. CSV and JSON uploads don't need ZIP decompression. Extract and choose `activities.csv` if an archive is ZIP64, password protected, or uses another compression method. CSV/JSON and the CSV inside a ZIP have a 20 MB safety limit; the overall archive can be much larger.

Standalone FIT, GPX, and TCX uploads aren't supported. This tracker uses the exercise descriptions in Strava's account-export CSV, which are present in your archive. A title such as "Weight Training" alone can't supply exercise names, weights, or reps.

Strava's unzoned export dates are interpreted as UTC. Dates and date filters are displayed in your device's time zone.

## Add new sessions from Strava

To add new Hevy workouts without the website, put them in a CSV with Strava's `activities.csv` columns and run:

```sh
npm run add-activities -- /absolute/path/to/new-activities.csv
```

Only sessions whose description starts with "Logged with hevyapp.com" and whose type is weight training are added. Sessions already in `data/workouts.json` are skipped, so running it twice adds nothing. Each run also writes the time to `data/last-updated.json`, which the site shows in a "Last updated" bubble at the top, in IST.

## Run locally

From this folder:

```sh
python3 -m http.server 4173
```

Open <http://localhost:4173/>. Don't double-click `index.html`; browsers block module/data requests from local file URLs.

To test the parsers and real workout data, use Node 24 or newer:

```sh
npm test
```

No package installation is needed.

To regenerate the data from your supplied archive, including all eligible strength sessions:

```sh
npm run prepare-data -- /absolute/path/to/strava-archive.zip
```

That command replaces the published dataset and test CSV. Review those files before committing. It copies only the strength session ID, date, title, elapsed time, exercise names, and recorded sets; private notes, GPS, media, and athlete measurements are excluded.
