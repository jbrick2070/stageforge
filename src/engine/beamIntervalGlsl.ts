// Shared by the individual and instanced Cinematic beam variants. The ray
// parameter stays in world metres after the fixture-space transform.
export const BEAM_INTERVAL_GLSL = /* glsl */ `
vec2 sfClipBeamInterval(vec2 interval, vec2 distanceBounds) {
  return vec2(max(interval.x, distanceBounds.x), min(interval.y, distanceBounds.y));
}

vec2 sfTaperedBeamInterval(vec3 o, vec3 d, vec3 shape, vec2 distanceBounds) {
  vec2 span = distanceBounds;
  if (abs(d.y) < 1e-8) {
    if (o.y < 0.0 || o.y > shape.z) return vec2(0.0);
  } else {
    vec2 ends = (vec2(0.0, shape.z) - o.y) / d.y;
    span = sfClipBeamInterval(span, vec2(min(ends.x, ends.y), max(ends.x, ends.y)));
  }
  if (span.x >= span.y) return vec2(0.0);

  // Solve over a bounded parameter to keep the linear and quadratic cases
  // comparable. The finite positive-radius frustum has a convex interior.
  vec3 p = o + d * span.x;
  vec3 step = d * (span.y - span.x);
  float slope = (shape.y - shape.x) / shape.z;
  float r = shape.x + slope * p.y;
  float dr = slope * step.y;
  float a = dot(step.xz, step.xz) - dr * dr;
  float b = dot(p.xz, step.xz) - r * dr;
  float c = dot(p.xz, p.xz) - r * r;
  float scale = max(abs(a), max(abs(b), abs(c)));
  if (scale == 0.0) return vec2(0.0);

  vec2 cuts = vec2(1.0);
  if (abs(a) <= 1e-7 * scale) {
    if (abs(b) > 1e-7 * scale) cuts.x = clamp(-c / (2.0 * b), 0.0, 1.0);
  } else {
    // Cross-product form avoids losing the narrow opening when subtracting
    // two large terms for a ray pointing almost exactly along the shaft.
    float crossXZ = p.x * step.z - p.z * step.x;
    vec2 side = r * step.xz - dr * p.xz;
    float discriminant = dot(side, side) - crossXZ * crossXZ;
    if (discriminant > 0.0) {
      float q = -b - (b < 0.0 ? -1.0 : 1.0) * sqrt(discriminant);
      if (q != 0.0) {
        vec2 roots = vec2(q / a, c / q);
        cuts = clamp(vec2(min(roots.x, roots.y), max(roots.x, roots.y)), 0.0, 1.0);
      }
    }
  }

  vec4 bounds = vec4(0.0, cuts, 1.0);
  for (int i = 0; i < 3; i++) {
    float lo = bounds[i];
    float hi = bounds[i + 1];
    float mid = (lo + hi) * 0.5;
    vec2 radial = p.xz + step.xz * mid;
    float limit = r + dr * mid;
    if (hi > lo && dot(radial, radial) < limit * limit) return mix(span.xx, span.yy, vec2(lo, hi));
  }
  return vec2(0.0);
}

// Integral of density * exp(-extinction * metres) over a uniform segment.
// Expand (1 - exp(-tau)) / tau near zero to retain vanishingly thin chords.
float sfUniformBeamScatter(float density, float metres) {
  float tau = 0.18 * density * metres;
  float meanTransmission = tau < 0.02 ? 1.0 - tau * (0.5 - tau / 6.0) : (1.0 - exp(-tau)) / tau;
  return density * metres * meanTransmission;
}

float sfSegmentedBeamScatter(vec3 density, float segment) {
  vec3 tau = 0.18 * density * segment;
  vec3 thin = 1.0 - tau * (0.5 - tau / 6.0);
  vec3 thick = (1.0 - exp(-tau)) / max(tau, vec3(1e-6));
  vec3 seg = density * segment * mix(thick, thin, vec3(lessThan(tau, vec3(0.02))));
  return seg.x + seg.y * exp(-tau.x) + seg.z * exp(-(tau.x + tau.y));
}
`;
