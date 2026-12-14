// These eager shader modules share both startup graphs. Keep the source readable
// in development and omit GLSL comments and indentation from production strings.
export function compactSharedShaderSources() {
  return {
    name: 'stageforge-compact-shared-shaders',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!/[/\\]src[/\\]engine[/\\](?:shaders|beamPools|ildaScanEnergy|prismPattern|goboProjection|ledWallResponse|crowdLighting|crowdDanceShader|neonFrame|multiCellFaces|glareAndHaloSystem)\.ts$/.test(id)) return;
      const code = source.replace(/(export const LED_WALL_(?:VERT|FRAG) = )?\/\* glsl \*\/\s*`((?:\\[^\r\n]|[^`\\])*)`/g, (_, ledDeclaration, shader) => {
        let compact = shader
          .replace(/^[\t ]*\/\/[^\r\n]*\r?\n|[\t ]+\/\/[^\r\n]*/gm, '')
          .replace(/^[\t ]+/gm, '');
        if (ledDeclaration) compact = compact.replace(/[\t ]*([(),;])[\t ]*/g, '$1');
        return `${ledDeclaration ?? ''}/* glsl */ \`${compact}\``;
      });
      return { code, map: null };
    },
  };
}
