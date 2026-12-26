# Motion and loading: design plan

Goal: the app feels alive and never shows a blank screen, without slowing work down or tiring the eye. One idea ties
it together: **the ring of dots in the ScalePods logo**. It is the loader, the progress marker and the background.

## What was wrong

Every page drew its own menu and top bar, so each click threw the whole screen away and showed a small spinner. The
signed-in screens now share one frame (`src/app/(app)/layout.tsx`). Only the content area changes.

## The pieces

| Moment | What people see | Where |
| --- | --- | --- |
| First load | The logo's dots fly in, form the mark, then orbit | `app/loading.tsx`, `ui/PodLoader.tsx` |
| Changing screen | The menu stays. A skeleton in the shape of the next screen, with the logo turning over it | `(app)/loading.tsx`, `loading/PageSkeleton.tsx` |
| Any wait after a click | A thin line under the top bar with a small logo rolling at its head | `loading/RouteProgress.tsx` |
| AI jobs | The same rolling logo on the job's real percent | `JobProgress.tsx` |
| Buttons and small waits | A small ring of dots | `ui/Spinner.tsx` |
| Behind every screen | Logos in 3D, turning slowly. They lean with the cursor, dots move away from it, a click sends a ripple | `motion/LivingBackground.tsx` |
| Content arriving | Blocks rise in, one after another. Cards further down rise as they are scrolled to | `globals.css` |
| Pointing at things | A soft light follows the cursor on cards. The menu highlight slides. Icons lift. Buttons catch light | `motion/PointerGlow.tsx`, `Sidebar.tsx` |
| Numbers | Tiles count up once | `ui/CountUp.tsx` |

## Rules

1. **Movement explains something**: what arrived, where it went, what is loading. No movement for its own sake on
   things people read or fill in.
2. **Quick**: 120 to 200 ms for a touch, 300 to 500 ms for something arriving. Only the background is slow.
3. **Cheap**: animate `opacity`, `translate`, `scale` and `rotate` only. No animation library.
4. **Independent properties**: entrances use `translate`, never `transform`, so hover effects keep working and fixed
   windows are not trapped.
5. **Reduced motion is respected** everywhere: the device setting stops all of it, and Settings has a switch for the
   background.
6. **The background yields**: it draws at most 30 frames a second, stops in a hidden tab, and stops by itself on a
   computer that cannot keep up.
7. **Loading states are honest**: a skeleton never shows invented numbers, and a failed load shows the error screen.

Icons stay on Lucide: one family, one stroke width.
