// These eager shader modules share both startup graphs. Keep the source readable
// in development and omit GLSL comments and indentation from production strings.
export function compactSharedShaderSources() {
  return {
    name: 'stageforge-compact-shared-shaders',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!/[/\\]src[/\\]engine[/\\](?:shaders|beamPools|ildaScanEnergy)\.ts$/.test(id)) return;
      const code = source.replace(/\/\* glsl \*\/\s*`((?:\\[^\r\n]|[^`\\])*)`/g, (_, shader) => {
        const compact = shader
          .replace(/^[\t ]*\/\/[^\r\n]*\r?\n|[\t ]+\/\/[^\r\n]*/gm, '')
          .replace(/^[\t ]+/gm, '');
        return `/* glsl */ \`${compact}\``;
      });
      return { code, map: null };
    },
  };
}
