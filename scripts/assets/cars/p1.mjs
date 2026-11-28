// McLaren P1 (vecarz, Sketchfab). Faces +Z, one node per part with corner names
// (L is the driver's left). See car-models.md, "p1".

const corners = (key) => new RegExp(`(Tyre_${key}|Rim_${key}1|Brake_Disk_${key}|g_Susp_Hub_${key})(_|/)`);

export default {
  source: 'p1.glb',
  forward: '+z',
  up: '+y',
  centre: [0, -0.0011],
  // Body as near the spec's centre as the 6 cm axle tolerance allows.
  axleMid: 0,
  tyres: { material: /^Tyre$/ },
  wheelSplit: 'named',
  // The source calls the left side L; the pipeline's corners are the driver's.
  corners: { FL: corners('LF'), FR: corners('RF'), RL: corners('LR'), RR: corners('RR') },
  groups: [
    { group: 'spin', node: /(Tyre_(LF|RF|LR|RR)|Rim_(LF|RF|LR|RR)1|Brake_Disk_(LF|RF|LR|RR))(_|\/)/ },
    // To stay within 60 draws: the uprights, hidden behind the wheels, ride with the body,
    // and the rear calipers lose their lettering.
    { group: 'body', node: /g_Susp_Hub_/, material: /^Mechanicals$/ },
    { group: 'hidden', node: /g_Susp_Hub_(LR|RR)(_|\/)/, material: /^Details$/ },
    { group: 'hub', node: /g_Susp_Hub_(LF|RF|LR|RR)(_|\/)/ },
    { group: 'steering', node: /GEO_(STEER1|PAD_[LR])(_|\/)/ },
    // The instrument cluster ahead of the driver; the other pieces of this material are small lamps.
    {
      group: 'screen', material: /^INT_DISPLAY$/, node: /polymsh_SUB9/,
      islandIn: { min: [0.2, 0.7, 0.1], max: [0.45, 0.86, 0.75] },
    },
    { group: 'mirrors', material: /^Mirror$/ },
    { group: 'lamps_head', material: /^Headlights$/ },
    { group: 'lamps_brake', node: /LIGHT_BRAKE/ },
  ],
  // The four decal materials share one atlas; one finish serves them all within 60 draws.
  merge: [{ from: /^INT_Decals_(REF_GLOSS|REF_AT_GLOSS|FLAT)$/, to: 'INT_Decals_REF_spec' }],
  materials: [
    // Authored to glow white; the game lights the lamps itself.
    { match: /^Chrome$/, edit: (m) => m.setEmissiveFactor([0, 0, 0]) },
  ],
  textures: { size: 1024, quality: 82 },
  screenUv: 'planar',
  steeringRake: 13.1,
};
