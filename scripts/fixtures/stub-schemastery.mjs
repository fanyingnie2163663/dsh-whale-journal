// 测试用最小 @deepseek-ai/schemastery stub：Config 在测试里只被构造、不被宿主校验，
// 所以给一个可无限链式调用（.default/.min/.description…）的 Proxy 即可。
const chain = new Proxy(function chainValue() {}, {
  get: () => chain,
  apply: () => chain
});

const Schema = {
  string: () => chain,
  natural: () => chain,
  number: () => chain,
  boolean: () => chain,
  array: () => chain,
  object: () => chain
};

export default Schema;
