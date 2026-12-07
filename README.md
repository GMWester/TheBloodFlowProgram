# BloodCalc

A scientific calculator with graphing for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram).

**Calculate**
- `+ − × ÷`, powers, percent (`50+10%` = 55), brackets, factorial `n!`, and implied multiplication (`2x`, `3(4)`, `2π`).
- Scientific functions:
  - trigonometry in degrees or radians (`sin`, `cos`, `tan`, `sec`, `csc`, `cot` and their inverses)
  - hyperbolic functions
  - `ln`, `log` (any base), `exp`, roots
  - `abs`, rounding, `gcd`, `lcm`, `nCr`, `nPr`, `gamma`, `mod`, `isprime`
- Statistics: `mean`, `median`, `stdev`, `variance`, `min`, `max`, `total`.
- Numbers in other bases: type `0xFF`, `0b1010`, `0o17`; results show in hex, octal and binary. Bitwise functions are included.
- Variables (`a = 5`) and your own functions (`f(x) = x^2 + 1`), saved for next time.
- Calculus and solving:
  - `diff(f, at)`: derivative
  - `integ(f, a, b)`: integral, also over infinite ranges
  - `solve(f, guess)`: solve f = 0
  - `sum` and `prod` of series
  - typing an equation such as `x^2 = 2` solves it

**Graph**
- Plot several curves at once:
  - `y = …` (or just an expression in `x`)
  - `x = …`
  - polar `r = …θ`
  - parametric `(x(t), y(t))`
  - your own functions
- Drag to move, pinch or scroll to zoom, and tap a curve to read values.
- Roots, minima, maxima, y-intercepts and intersections are marked automatically.

**Widget:** "Quick calc", a one-line calculator that uses your variables and functions. On Android it shows your last result.

**Settings** (in BloodFlow's Settings page): decimal places, thousands separator, history, base display, graph grid, key points, and the polar/parametric range.

Licensed under the GNU GPL v2.0 (see `LICENSE`). Technical details for maintainers are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
