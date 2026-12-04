// @ts-check

// Local ESLint plugin of the repo (card 1.4).
//
// Rule `widget-asset-src` (ADR-0011): in a widget, the image address of `<img>` (`src`,
// `srcSet`) and of the SVG `<image>` (`href`, `xlinkHref`, `xlink:href`), and the content of
// `url()`, come only from `assets.resolve(...)` or `assets.local(...)`. The widget never makes
// or changes an image address. Allowed forms [PROPOSED, ADR-0018]:
//
//   <img src={assets.local('logo.png')} />
//   <img src={assets.resolve(data.value.logo) ?? assets.local('placeholder.png')} />
//   <img src={cond ? assets.resolve(a) : assets.local('b.png')} />
//   backgroundImage: `url(${assets.local('bg.png')})`
//
// A literal, a concatenation, a template string with other text, a variable or a spread of
// props on `<img>` or `<image>` fails. `props.assets.local(...)` is also accepted. Each string
// that contains `url(` fails, also outside a style: the rule cannot know where a string goes.

// AST nodes come from the parser (ESTree + JSX); the rule reads only a few fields.
/** @typedef {any} Node */

const assetMethods = new Set(['resolve', 'local']);
/** The attributes that give an image address, for each image element. */
const imageAttributes = new Map([
  ['img', new Set(['src', 'srcSet'])],
  ['image', new Set(['href', 'xlinkHref', 'xlink:href'])],
]);
const urlPattern = /url\(/i;

/**
 * True for `assets.resolve(...)`, `assets.local(...)` and `<x>.assets.<method>(...)`.
 * @param {Node} node
 * @returns {boolean}
 */
function isAssetsCall(node) {
  if (node.type !== 'CallExpression') return false;
  const callee = node.callee;
  if (callee.type !== 'MemberExpression' || callee.computed) return false;
  if (callee.property.type !== 'Identifier' || !assetMethods.has(callee.property.name)) return false;
  const object = callee.object;
  if (object.type === 'Identifier') return object.name === 'assets';
  return (
    object.type === 'MemberExpression' &&
    !object.computed &&
    object.property.type === 'Identifier' &&
    object.property.name === 'assets'
  );
}

/**
 * True if each value that the expression can have is the direct result of an assets call.
 * @param {Node} node
 * @returns {boolean}
 */
function isAssetsValue(node) {
  if (isAssetsCall(node)) return true;
  if (node.type === 'LogicalExpression') return isAssetsValue(node.left) && isAssetsValue(node.right);
  if (node.type === 'ConditionalExpression') return isAssetsValue(node.consequent) && isAssetsValue(node.alternate);
  return false;
}

/**
 * The only template with `url(` that is allowed: `url(${assets...})`, optionally with quotes.
 * @param {any} node TemplateLiteral
 * @returns {boolean}
 */
function isAllowedUrlTemplate(node) {
  if (node.expressions.length !== 1 || node.quasis.length !== 2) return false;
  const [head, tail] = node.quasis.map((/** @type {any} */ quasi) => quasi.value.cooked ?? '');
  const quote = head?.match(/^url\((['"]?)$/i)?.[1];
  if (quote === undefined || tail !== `${quote})`) return false;
  const expression = node.expressions[0];
  return expression !== undefined && isAssetsValue(expression);
}

/**
 * The name of a JSX attribute: `src`, or `xlink:href` for a namespaced name.
 * @param {any} name JSXIdentifier or JSXNamespacedName
 * @returns {string}
 */
function attributeName(name) {
  return name.type === 'JSXNamespacedName' ? `${name.namespace.name}:${name.name.name}` : name.name;
}

/** @type {import('eslint').Rule.RuleModule} */
const widgetAssetSrc = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'In a widget, the `src` of `<img>` and the content of `url()` come only from `assets.resolve(...)` or `assets.local(...)`.',
    },
    schema: [],
    messages: {
      imgSrc:
        'The `{{ attribute }}` of `<{{ element }}>` must be the direct result of `assets.resolve(...)` or `assets.local(...)` (ADR-0011).',
      imgSpread:
        'Do not spread props on `<{{ element }}>`: give the image address as the direct result of `assets.resolve(...)` or `assets.local(...)` (ADR-0011).',
      url: 'The content of `url()` must be the direct result of `assets.resolve(...)` or `assets.local(...)`, written as `url(${assets.local(...)})` (ADR-0011).',
    },
  },
  create(context) {
    return {
      /** @param {any} node JSXOpeningElement */
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier') return;
        const element = node.name.name;
        const checked = imageAttributes.get(element);
        if (!checked) return;
        for (const attribute of node.attributes) {
          if (attribute.type === 'JSXSpreadAttribute') {
            context.report({ node: attribute, messageId: 'imgSpread', data: { element } });
            continue;
          }
          const name = attributeName(attribute.name);
          if (!checked.has(name)) continue;
          const value = attribute.value;
          const ok = value?.type === 'JSXExpressionContainer' && isAssetsValue(value.expression);
          if (!ok) context.report({ node: attribute, messageId: 'imgSrc', data: { element, attribute: name } });
        }
      },
      /** @param {any} node Literal */
      Literal(node) {
        if (typeof node.value === 'string' && urlPattern.test(node.value)) {
          context.report({ node, messageId: 'url' });
        }
      },
      /** @param {any} node TemplateLiteral */
      TemplateLiteral(node) {
        const text = node.quasis.map((/** @type {any} */ quasi) => quasi.value.cooked ?? quasi.value.raw).join('');
        if (urlPattern.test(text) && !isAllowedUrlTemplate(node)) {
          context.report({ node, messageId: 'url' });
        }
      },
    };
  },
};

export default {
  meta: { name: 'magicdashboard' },
  rules: { 'widget-asset-src': widgetAssetSrc },
};
