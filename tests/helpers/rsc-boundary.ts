import { readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

// The analyzer behind tests/unit/rsc-boundary.test.ts. Type-checked rather
// than regex: "an identifier bound to a function" is a question about types
// (a const arrow, a declared function, an imported helper, a spread object's
// members), and the checker answers it for every shape at once.
//
// A JSX tag is client when its import leads to a client reference. The guard
// walks re-exports hop by hop to the declaring file (named, renamed, default,
// namespace and `export *`, or an import exported again); a 'use client' banner
// on any hop, or a CLIENT_PACKAGES specifier, is enough.
//
// Allowed: Server Actions, passed directly as a prop. Each crosses as a server
// reference:
// - a function whose own body opens with the 'use server' directive: an
//   inline function or arrow, or an identifier bound to one by a function
//   declaration or a `const`, local or imported from any module;
// - a function, a variable or the default export declared in a module whose
//   top-level banner is 'use server';
// - `.bind(...)` on either, when each bound argument is itself a Server Action
//   or function-free data: Flight serializes the arguments too;
// - a `const` alias of any of these (`const save = saveDraft`,
//   `const b = act.bind(null, id)`), chained or imported.
// Parentheses, `as`, `satisfies` and `!` around a value are looked through.
//
// Known blind spots — each one passes the guard and fails at request time:
// - Every function and variable declared in a 'use server' module counts as an
//   action, its local helpers included: a sync helper handed to a client
//   component from inside such a module is missed.
// - A type-erased value (`as never`, `any`) has no call signatures to find.
// - Non-plain objects are not opened: a class instance, or a library type such
//   as URLSearchParams, is not flagged though Flight rejects it. Functions
//   nested in plain objects, arrays and records ARE found, but only down to
//   MAX_PROP_DEPTH levels.
// - The check is static: what a value's type does not show (a Proxy's traps,
//   anything added at runtime) is missed.
// - A client component reached through a local alias (`const C = W`, also
//   when another module exports that alias), a member of a local object or a
//   prop is not seen as client: only import and re-export hops are followed.
//   Nor is one wrapped in a call by a banner-less module (`memo(W)`,
//   `dynamic(() => import('./w'))` from next/dynamic).
// - An external client package is client only if CLIENT_PACKAGES names it —
//   .d.ts files carry no banner to read.
// - Only JSX is inspected: props handed to `createElement` are not.
// - 'client-value' covers direct imports from UI_MODULES only. A UI value
//   re-exported by another module, or a non-component used from any other
//   client module, is not flagged.
//
// False positives — a legal Server Action is flagged when it arrives:
// - through a spread attribute (`<form {...{ action }} />`), inside an object
//   prop, or as a JSX child;
// - through a destructured binding, a property of an object, a `let` or `var`
//   declared outside a 'use server' module (either may be reassigned), or a
//   conditional alias;
// - inside an object or array bound as an argument (`act.bind(null, [other])`);
// - as a default-exported arrow with its own directive (`export default async
//   () => { 'use server' }`; a default-exported function declaration is fine);
// - as an overloaded declaration: only the first signature, which has no body,
//   is inspected;
// - as a conditional bind, `cond ? act.bind(null, id) : undefined`, or
//   forwarded through a server component's own props (`<Row save={save} />`,
//   where Row is a server component that passes it on). Both are valid per the
//   Next docs (02-guides/interactive-apps.md).
// The guard has no allowlist: restructure so the action reaches the client
// prop directly (bind unconditionally and gate on the client side, or import
// the action in the component that renders the client element).

export type RscRule = 'function-prop' | 'client-value'

export interface RscViolation {
  readonly file: string
  readonly line: number
  readonly rule: RscRule
  readonly detail: string
}

/** The client barrel and the library behind it — values from here are client references. */
const UI_MODULES: ReadonlySet<string> = new Set(['@/lib/ui', '@crawfordyoung/ui'])

// Packages whose exports are client components. Their .d.ts files carry no
// 'use client' banner to read, so they are named here; in-repo modules are
// detected from their own banner.
const CLIENT_PACKAGES: ReadonlySet<string> = new Set([...UI_MODULES, 'next/link', 'next/image'])

const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set(['.ts', '.tsx'])

// A lowercase name (`toast`, `buttonVariants`, a hook) or an ALL_CAPS constant
// (`MOTION`, `EASE`) cannot be a component, whatever it is used for.
const NON_COMPONENT_NAME = /^(?:[a-z]|[A-Z][A-Z0-9_]+$)/

// How deep the guard opens nested props. Data props are shallow; the cap only
// bounds a pathological type the `seen` set does not already stop.
const MAX_PROP_DEPTH = 8

export function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name)))
    .filter((entry) => !entry.name.endsWith('.d.ts'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort()
}

export function createBoundaryProgram(root: string, files: readonly string[]): ts.Program {
  const configPath = path.join(root, 'tsconfig.json')
  const { config } = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file))
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, root)
  return ts.createProgram({
    rootNames: [...files],
    options: { ...options, noEmit: true, incremental: false },
  })
}

/** Whether `directive` appears in the prologue: the leading run of string-literal statements. */
function hasDirective(statements: ts.NodeArray<ts.Statement>, directive: string): boolean {
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break
    if (statement.expression.text === directive) return true
  }
  return false
}

/** A function whose own block body opens with 'use server': an expression body has no prologue. */
function hasUseServerBody(fn: ts.FunctionLikeDeclarationBase): boolean {
  return (
    fn.body !== undefined && ts.isBlock(fn.body) && hasDirective(fn.body.statements, 'use server')
  )
}

/** The value inside parentheses and type-only wrappers: `(x)`, `x as T`, `x satisfies T`, `x!`. */
function unwrap(expression: ts.Expression): ts.Expression {
  let inner = expression
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAssertionExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isNonNullExpression(inner)
  ) {
    inner = inner.expression
  }
  return inner
}

function hasUseClientBanner(sourceFile: ts.SourceFile): boolean {
  return hasDirective(sourceFile.statements, 'use client')
}

/** The files under `files` that run on the server: no 'use client' banner. */
export function serverFiles(program: ts.Program, files: readonly string[]): string[] {
  return files.filter((file) => {
    const sourceFile = program.getSourceFile(file)
    return sourceFile !== undefined && !hasUseClientBanner(sourceFile)
  })
}

function moduleSpecifierOf(declaration: ts.ImportDeclaration): string {
  return (declaration.moduleSpecifier as ts.StringLiteral).text
}

class FileScan {
  readonly violations: RscViolation[] = []

  constructor(
    private readonly program: ts.Program,
    private readonly checker: ts.TypeChecker,
    private readonly sourceFile: ts.SourceFile,
  ) {}

  private report(node: ts.Node, rule: RscRule, detail: string): void {
    const { line } = this.sourceFile.getLineAndCharacterOfPosition(node.getStart(this.sourceFile))
    this.violations.push({ file: this.sourceFile.fileName, line: line + 1, rule, detail })
  }

  /**
   * Whether an import or re-export declaration leads to a client reference.
   * `members` are the property names read off the binding (`ns.Widget`).
   */
  private isClientAlias(
    declaration: ts.Declaration,
    members: readonly string[],
    seen: Set<string>,
  ): boolean {
    const follow = (specifier: ts.Expression, path: readonly string[]): boolean =>
      this.isClientExport(specifier, path, seen)
    if (ts.isImportSpecifier(declaration)) {
      const name = (declaration.propertyName ?? declaration.name).text
      return follow(declaration.parent.parent.parent.moduleSpecifier, [name, ...members])
    }
    if (ts.isImportClause(declaration)) {
      return follow(declaration.parent.moduleSpecifier, ['default', ...members])
    }
    if (ts.isNamespaceImport(declaration)) {
      return follow(declaration.parent.parent.moduleSpecifier, members)
    }
    if (ts.isNamespaceExport(declaration)) {
      // The grammar gives `export * as ns` a module specifier.
      return follow(declaration.parent.moduleSpecifier as ts.Expression, members)
    }
    if (ts.isExportAssignment(declaration)) {
      return this.isClientName(declaration.expression, members, seen)
    }
    // Anything else is a local declaration, not an alias.
    if (!ts.isExportSpecifier(declaration)) return false
    const { moduleSpecifier } = declaration.parent.parent
    if (moduleSpecifier !== undefined) {
      const name = (declaration.propertyName ?? declaration.name).text
      return follow(moduleSpecifier, [name, ...members])
    }
    const local = this.checker.getExportSpecifierLocalTargetSymbol(declaration)
    const target = local?.declarations?.[0]
    return target !== undefined && this.isClientAlias(target, members, seen)
  }

  /** Whether a name used as a value (`Widget`, `ns.Widget`) leads to a client reference. */
  private isClientName(
    expression: ts.Expression,
    members: readonly string[],
    seen: Set<string>,
  ): boolean {
    const path = [...members]
    let root = unwrap(expression)
    while (ts.isPropertyAccessExpression(root)) {
      path.unshift(root.name.text)
      root = unwrap(root.expression)
    }
    const declaration = this.checker.getSymbolAtLocation(root)?.declarations?.[0]
    return declaration !== undefined && this.isClientAlias(declaration, path, seen)
  }

  /**
   * Walks the export `path` of the module `specifier` names, one re-export hop
   * at a time: a 'use client' banner (or a CLIENT_PACKAGES name) on ANY hop
   * makes what passes through it a client reference.
   */
  private isClientExport(
    specifier: ts.Expression,
    path: readonly string[],
    seen: Set<string>,
  ): boolean {
    const { text } = specifier as ts.StringLiteral
    if (CLIENT_PACKAGES.has(text)) return true
    const resolved = ts.resolveModuleName(
      text,
      specifier.getSourceFile().fileName,
      this.program.getCompilerOptions(),
      ts.sys,
    ).resolvedModule
    if (resolved === undefined || resolved.isExternalLibraryImport === true) return false
    const target = this.program.getSourceFile(resolved.resolvedFileName)
    if (target === undefined) return false
    if (hasUseClientBanner(target)) return true

    const [name, ...members] = path
    const visit = `${target.fileName}:${path.join('.')}`
    if (name === undefined || seen.has(visit)) return false
    seen.add(visit)
    const own = this.checker
      .getSymbolAtLocation(target)
      ?.exports?.get(ts.escapeLeadingUnderscores(name))
    if (own !== undefined) {
      const declaration = own.declarations?.[0]
      return declaration !== undefined && this.isClientAlias(declaration, members, seen)
    }
    // `export *` makes no symbol of its own, and never passes `default` on.
    if (name === 'default') return false
    return target.statements.some((statement) => {
      if (!ts.isExportDeclaration(statement) || statement.exportClause !== undefined) return false
      const { moduleSpecifier } = statement
      if (moduleSpecifier === undefined) return false
      const starModule = this.checker.getSymbolAtLocation(moduleSpecifier)
      return (
        starModule !== undefined &&
        this.checker.tryGetMemberInModuleExports(name, starModule) !== undefined &&
        this.isClientExport(moduleSpecifier, path, seen)
      )
    })
  }

  /** Host elements are a boundary too: Flight cannot serialize a DOM handler. */
  private isClientTag(tagName: ts.JsxTagNameExpression): boolean {
    // `<svg:rect>`-style namespaced tags are host elements with no handlers here.
    if (ts.isJsxNamespacedName(tagName)) return false
    if (ts.isIdentifier(tagName) && /^[a-z]/.test(tagName.text)) return true
    return this.isClientName(tagName, [], new Set())
  }

  /**
   * A Server Action reference, which Flight serializes as an id rather than
   * rejecting. The header lists what counts as one. `seen` stops circular
   * aliases.
   */
  private isServerAction(node: ts.Expression, seen: Set<ts.Declaration> = new Set()): boolean {
    const expression = unwrap(node)
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) {
      return hasUseServerBody(expression)
    }
    if (
      ts.isCallExpression(expression) &&
      ts.isPropertyAccessExpression(expression.expression) &&
      expression.expression.name.text === 'bind'
    ) {
      return (
        this.isServerAction(expression.expression.expression, seen) &&
        expression.arguments.every((argument) => this.isBindable(argument, seen))
      )
    }
    if (!ts.isIdentifier(expression) && !ts.isPropertyAccessExpression(expression)) return false
    const symbol = this.checker.getSymbolAtLocation(expression)
    if (symbol === undefined) return false
    const target =
      (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : this.checker.getAliasedSymbol(symbol)
    const declaration = target.valueDeclaration
    if (declaration === undefined) return false
    const inActionModule = hasDirective(declaration.getSourceFile().statements, 'use server')
    if (ts.isFunctionDeclaration(declaration)) {
      return inActionModule || hasUseServerBody(declaration)
    }
    // `export default async () => {}`
    if (ts.isExportAssignment(declaration)) return inActionModule
    // Not a property or a parameter: either can hold any function.
    if (!ts.isVariableDeclaration(declaration)) return false
    if (inActionModule) return true
    // A `const` carries its initializer's value; a `let` or `var` may be reassigned.
    const isConst = (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0
    const { initializer } = declaration
    if (!isConst || initializer === undefined || seen.has(declaration)) return false
    seen.add(declaration)
    return this.isServerAction(initializer, seen)
  }

  /** An argument Flight can serialize with a bound action: a Server Action, or function-free data. */
  private isBindable(argument: ts.Expression, seen: ReadonlySet<ts.Declaration>): boolean {
    return (
      // A copy: two arguments may name the same action.
      this.isServerAction(argument, new Set(seen)) ||
      this.functionPath(this.checker.getTypeAtLocation(argument)) === undefined
    )
  }

  private isLibraryFile(sourceFile: ts.SourceFile): boolean {
    return (
      this.program.isSourceFileFromExternalLibrary(sourceFile) ||
      this.program.isSourceFileDefaultLibrary(sourceFile)
    )
  }

  /**
   * An object Flight walks member by member: an object literal or type literal,
   * a mapped type (`Readonly<...>`, `Record<...>`), or an interface declared in
   * this repo. Classes and library interfaces (`Date`, `URLSearchParams`, a
   * React element) are not opened — their methods are not props.
   */
  private isPlainObjectType(type: ts.Type): boolean {
    if ((type.flags & ts.TypeFlags.Object) === 0) return false
    const { objectFlags } = type as ts.ObjectType
    if ((objectFlags & (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped)) !== 0) return true
    const symbol = type.getSymbol()
    if (symbol === undefined || (symbol.flags & ts.SymbolFlags.Interface) === 0) return false
    if ((symbol.flags & ts.SymbolFlags.Class) !== 0) return false
    return (symbol.declarations ?? []).every(
      (declaration) => !this.isLibraryFile(declaration.getSourceFile()),
    )
  }

  /**
   * Where a function hides in a value of `type`: '' for the value itself,
   * `.options.onOpen` or `[].onPick` for one nested in plain objects, arrays or
   * records, undefined for none. `seen` stops recursive types.
   */
  private functionPath(
    type: ts.Type,
    depth = 0,
    seen: Set<ts.Type> = new Set(),
  ): string | undefined {
    const value = this.checker.getNonNullableType(type)
    if (seen.has(value)) return undefined
    seen.add(value)
    const parts = value.isUnion() ? value.types : [value]
    if (parts.some((part) => part.getCallSignatures().length > 0)) return ''
    if (depth >= MAX_PROP_DEPTH) return undefined
    for (const part of parts) {
      const path = this.nestedFunctionPath(part, depth + 1, seen)
      if (path !== undefined) return path
    }
    return undefined
  }

  private nestedFunctionPath(type: ts.Type, depth: number, seen: Set<ts.Type>): string | undefined {
    if (this.checker.isArrayType(type) || this.checker.isTupleType(type)) {
      for (const element of this.checker.getTypeArguments(type as ts.TypeReference)) {
        const path = this.functionPath(element, depth, seen)
        if (path !== undefined) return `[]${path}`
      }
      return undefined
    }
    if (!this.isPlainObjectType(type)) return undefined
    for (const member of this.checker.getPropertiesOfType(type)) {
      const path = this.functionPath(this.checker.getTypeOfSymbol(member), depth, seen)
      if (path !== undefined) return `.${member.name}${path}`
    }
    for (const index of this.checker.getIndexInfosOfType(type)) {
      const path = this.functionPath(index.type, depth, seen)
      if (path !== undefined) return `[${this.checker.typeToString(index.keyType)}]${path}`
    }
    return undefined
  }

  private checkAttributes(tag: string, attributes: ts.JsxAttributes): void {
    for (const attribute of attributes.properties) {
      if (ts.isJsxSpreadAttribute(attribute)) {
        const spread = this.checker.getTypeAtLocation(attribute.expression)
        for (const member of this.checker.getPropertiesOfType(spread)) {
          const memberType = this.checker.getTypeOfSymbolAtLocation(member, attribute)
          const path = this.functionPath(memberType)
          if (path !== undefined) {
            this.report(attribute, 'function-prop', `<${tag} {...} ${member.name}${path}>`)
          }
        }
        continue
      }
      const initializer = attribute.initializer
      if (initializer === undefined || !ts.isJsxExpression(initializer)) continue
      if (initializer.expression === undefined) continue
      if (this.isServerAction(initializer.expression)) continue
      const path = this.functionPath(this.checker.getTypeAtLocation(initializer.expression))
      if (path !== undefined) {
        const name = attribute.name.getText(this.sourceFile)
        this.report(attribute, 'function-prop', `<${tag} ${name}${path}>`)
      }
    }
  }

  private checkChildren(tag: string, children: ts.NodeArray<ts.JsxChild>): void {
    for (const child of children) {
      if (!ts.isJsxExpression(child) || child.expression === undefined) continue
      const path = this.functionPath(this.checker.getTypeAtLocation(child.expression))
      if (path !== undefined) {
        this.report(child, 'function-prop', `<${tag} children${path}>`)
      }
    }
  }

  private visitJsx = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node
      if (this.isClientTag(opening.tagName)) {
        const tag = opening.tagName.getText(this.sourceFile)
        this.checkAttributes(tag, opening.attributes)
        if (ts.isJsxElement(node)) this.checkChildren(tag, node.children)
      }
    }
    ts.forEachChild(node, this.visitJsx)
  }

  private isTagPosition(identifier: ts.Identifier): boolean {
    let node: ts.Node = identifier
    while (ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node) {
      node = node.parent
    }
    const parent = node.parent
    return (
      (ts.isJsxOpeningElement(parent) ||
        ts.isJsxSelfClosingElement(parent) ||
        ts.isJsxClosingElement(parent)) &&
      parent.tagName === node
    )
  }

  private isTypePosition(identifier: ts.Identifier): boolean {
    for (let node: ts.Node = identifier; !ts.isSourceFile(node); node = node.parent) {
      if (ts.isTypeNode(node)) return true
    }
    return false
  }

  private checkValueUses(binding: ts.Identifier, isNamespace: boolean): void {
    const symbol = this.checker.getSymbolAtLocation(binding)
    if (symbol === undefined) return
    const target = this.checker.getAliasedSymbol(symbol)
    // An interface or type alias imported without `type` is erased anyway.
    if (!isNamespace && (target.flags & ts.SymbolFlags.Value) === 0) return

    if (!isNamespace && NON_COMPONENT_NAME.test(binding.text)) {
      this.report(binding, 'client-value', `${binding.text} is not a component`)
      return
    }

    const visit = (node: ts.Node): void => {
      if (
        ts.isIdentifier(node) &&
        node !== binding &&
        node.text === binding.text &&
        this.checker.getSymbolAtLocation(node) === symbol &&
        !this.isTagPosition(node) &&
        !this.isTypePosition(node)
      ) {
        this.report(node, 'client-value', `${binding.text} is used outside a JSX tag`)
      }
      ts.forEachChild(node, visit)
    }
    visit(this.sourceFile)
  }

  private checkUiImports(): void {
    for (const statement of this.sourceFile.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      if (!UI_MODULES.has(moduleSpecifierOf(statement))) continue
      const clause = statement.importClause
      if (clause === undefined || clause.isTypeOnly) continue

      if (clause.name !== undefined) this.checkValueUses(clause.name, false)
      const bindings = clause.namedBindings
      if (bindings === undefined) continue
      if (ts.isNamespaceImport(bindings)) {
        this.checkValueUses(bindings.name, true)
        continue
      }
      for (const element of bindings.elements) {
        if (!element.isTypeOnly) this.checkValueUses(element.name, false)
      }
    }
  }

  run(): RscViolation[] {
    this.checkUiImports()
    this.visitJsx(this.sourceFile)
    return this.violations
  }
}

/**
 * Every boundary violation in the server modules among `files`, in source
 * order: function-valued props or children handed to a client component or a
 * host element, and value uses of the client UI barrel that are not a JSX tag.
 */
export function findRscBoundaryViolations(
  program: ts.Program,
  files: readonly string[],
): RscViolation[] {
  const checker = program.getTypeChecker()
  return serverFiles(program, files).flatMap((file) => {
    const sourceFile = program.getSourceFile(file)
    if (sourceFile === undefined) return []
    return new FileScan(program, checker, sourceFile).run().sort((a, b) => a.line - b.line)
  })
}
