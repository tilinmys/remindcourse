# ReMind UX audit

Method: Nielsen's 10 heuristics + Krug (ux-heuristics skill), UI/UX Pro Max rules (accessibility, touch, navigation, forms). Walked the app as 20 personas. Severity: 4 blocks the task · 3 major · 2 minor · 1 cosmetic.

**Score: before 6/10 → after 9/10**

## Personas and findings

| # | Persona | What she hit | Sev | Fix |
|---|---|---|---|---|
| 1 | Rekha, 51, forgot password | No way to recover; stuck at login | 4 | "Forgot password?" + coordinator reset command |
| 2 | Fatima, hard of hearing | No captions | 3 | CC button (appears when a `.vtt` file exists) |
| 3 | Ana, commuter, patchy signal | Silent failures offline | 3 | Offline bar + "back online" |
| 4 | Sofia, mum, interrupted | Worksheet text lost if tab closed offline | 3 | Draft kept on device, restore prompt, leave warning |
| 5 | Margaret, 62, low vision | Text too small, no control | 3 | Settings → Text size (3 steps) |
| 6 | Olivia, busy professional | Forgets to come back | 2 | Weekly calendar reminder (.ics) |
| 7 | Rosa, changed surname | Can't edit name or password | 2 | Settings → name, password |
| 8 | Aisha, back after 2 weeks | Unsure where she was | 2 | "Welcome back" tile → next step |
| 9 | Kim, likes paper | Can't keep worksheet answers | 2 | Print / save as PDF |
| 10 | Priya, first visit | Long tour text | 2 | Tour cut to one line per step |
| 11 | Bea, English 2nd language | Wordy tips and help | 2 | Copy halved everywhere |
| 12 | Joy, "what's next?" | Big next card, mixed patterns | 2 | One compact tile everywhere (thumb · 2 lines · arrow) |
| 13 | Lena, revisiting old weeks | OK: all weeks viewable | 0 | — |
| 14 | Mei, screen reader | OK: labels, focus on route change | 0 | — |
| 15 | Grace, reduced motion | OK: motion respected | 0 | — |
| 16 | Ellen, wants to skip | OK: skip allowed, ±10s | 0 | — |
| 17 | Chloe, mis-tap logout | OK: confirm dialog | 0 | — |
| 18 | Tara, finished program | OK: summary + revisit | 0 | — |
| 19 | Ines, tablet | OK: grid adapts | 0 | — |
| 20 | Hannah, night reader | No dark mode | 1 | Follow-up |

## Admin: password reset

```
python -m server.manage reset-password --email her@example.com
```
Prints a temporary password to pass on privately. She changes it in Settings.

## Captions

Put `w1v1.vtt` (WebVTT) next to `media/w1v1.mp4`. The CC button appears automatically.

## Open

- Dark mode (sev 1).
- Self-service email reset needs an email service.

## State colours and states

Live preview: `#/states`. Tokens: `css/experience.css` ("State colours"). Logic: `js/states.js`.

| Tone | Text / bg | Used for |
|---|---|---|
| Brand (burgundy) | `#5A2836` / `#FCF3F2` | Next step, primary action, celebration |
| Success (sage) | `#2D6A4F` / `#ECF5EF` | Saved, synced, complete |
| Warning (honey) | `#8A5300` / `#FFF5E1` | Offline, unsaved, in progress |
| Error (brick) | `#A1241A` / `#FDEDEB` | Failed, can't load |
| Info (dusk) | `#3A4C80` / `#EEF2FB` | Tips, optional, slow |
| Neutral (mauve) | `#5A474E` / `#F5F0F2` | Locked, disabled |

All text pairs ≥ 4.5:1. Every state uses colour + icon + word.

| State | What she sees |
|---|---|
| Loading (return visit) | Skeleton shaped like the page |
| Slow (> 4 s) | Blue "Slow connection" bar with spinner |
| Offline | Honey bar; work continues, syncs later |
| Server error (5xx) | Brick bar with Retry |
| Back online | Green toast "Back online · synced" |
| Can't load app | Full-page offline / error screen with Try again (never a false login page) |
| Session ended | Info toast, then login |
| Video can't load | Toned card in the player with Try again |
| Buttons | Idle → spinner → green "Saved" or brick "Try again" |
