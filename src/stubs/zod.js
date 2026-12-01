// Substitui o zod no pacote de login: ele só é usado no "token anônimo", que o app não usa.
const passthrough = () => ({ parse: (x) => x, safeParse: (x) => ({ success: true, data: x }), optional() { return this; }, nullable() { return this; } });
const z = { object: passthrough, string: passthrough, number: passthrough, boolean: passthrough, array: passthrough, union: passthrough, literal: passthrough, any: passthrough, unknown: passthrough };
export default z;
export { z };
