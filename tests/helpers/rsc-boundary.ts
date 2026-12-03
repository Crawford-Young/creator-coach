import { readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

// The analyzer behind tests/unit/rsc-boundary.test.ts. Type-checked rather
// than regex: "an identifier bound to a function" is a question about types
// (a const arrow, a declared function, an imported helper, a spread object's
// members), and the checker answers it for every shape at once.
//
// Allowed: Server Actions, passed directly as a prop. Each crosses as a server
// reference:
// - a function whose own body opens with the 'use server' directive: an
//   inline function or arrow (parentheses aside), or an identifier bound to
//   one by a function declaration or a variable initialized with one, local
//   or imported from any module;
// - any binding declared in a module whose top-level banner is 'use server';
// - `.bind(...)` on either.
//
// Known blind spots — each one passes the guard and fails at request time:
// - Every binding in a 'use server' module counts as an action, its local
//   helpers included: a sync helper handed to a client component from inside
//   such a module is missed.
// - A type-erased value (`as never`, `any`) has no call signatures to find.
// - Non-plain objects are not opened: a class instance, or a library type such
//   as URLSearchParams, is not flagged though Flight rejects it. Functions
//   nested in plain objects, arrays and records ARE found.
// - A client component re-exported through a module with no banner of its own
//   is not seen as client: only the imported module's banner is read.
// - An external client package is client only if CLIENT_PACKAGES names it —
//   .d.ts files carry no banner to read.
// And false positives — a Server Action is flagged when it arrives through a
// spread attribute (`<form {...{ action }} />`), a local alias
// (`const save = saveDraft`), or an object prop.
// - A legal Next shape is also flagged: a conditional bind,
//   `cond ? act.bind(null, id) : undefined`, and an action forwarded through
//   a server component's own props (`<Row save={save} />`, where Row is a
//   server component that passes it on). Both are valid per the Next docs
//   (02-guides/interactive-apps.md). The guard has no allowlist: restructure
//   so the action reaches the client prop directly (bind unconditionally and
//   gate on the client side, or import the action in the component that
//   renders the client element).
//
// Further known limits (not flagged either way, by design):
// - A bind held in a const (`const b = act.bind(null, id)`) is read as an
//   alias, so it is flagged like one.
// - A default-exported arrow function ('use server' in its body) is not
//   resolved as an action.
// - Overloaded declarations: only the first signature is inspected.
// - Exotic false negatives (computed keys, getters, Proxy, values built at
//   runtime) are out of reach of a static type check.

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

function skipParentheses(expression: ts.Expression): ts.Expression {
  let inner = expression
  while (ts.isParenthesizedExpression(inner)) inner = inner.expression
  return inner
}

/** An inline function or arrow, parentheses aside, whose body opens with 'use server'. */
function isUseServerFunction(expression: ts.Expression): boolean {
  const inner = skipParentheses(expression)
  return (ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) && hasUseServerBody(inner)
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

function importDeclarationOf(symbol: ts.Symbol): ts.ImportDeclaration | undefined {
  const declaration = symbol.declarations?.[0]
  // A local binding has no ImportDeclaration ancestor, so this is undefined.
  return declaration === undefined
    ? undefined
    : ts.findAncestor(declaration, ts.isImportDeclaration)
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

  private isClientSpecifier(specifier: string): boolean {
    if (CLIENT_PACKAGES.has(specifier)) return true
    const resolved = ts.resolveModuleName(
      specifier,
      this.sourceFile.fileName,
      this.program.getCompilerOptions(),
      ts.sys,
    ).resolvedModule
    if (resolved === undefined || resolved.isExternalLibraryImport === true) return false
    const target = this.program.getSourceFile(resolved.resolvedFileName)
    return target !== undefined && hasUseClientBanner(target)
  }

  /** Host elements are a boundary too: Flight cannot serialize a DOM handler. */
  private isClientTag(tagName: ts.JsxTagNameExpression): boolean {
    // `<svg:rect>`-style namespaced tags are host elements with no handlers here.
    if (ts.isJsxNamespacedName(tagName)) return false
    let root: ts.Expression = tagName
    while (ts.isPropertyAccessExpression(root)) root = root.expression
    if (!ts.isIdentifier(root)) return false
    if (ts.isIdentifier(tagName) && /^[a-z]/.test(tagName.text)) return true
    const symbol = this.checker.getSymbolAtLocation(root)
    const declaration = symbol === undefined ? undefined : importDeclarationOf(symbol)
    return declaration !== undefined && this.isClientSpecifier(moduleSpecifierOf(declaration))
  }

  /**
   * A Server Action reference, which Flight serializes as an id rather than
   * rejecting: a function whose own body opens with the 'use server'
   * directive (inline, or bound to an identifier through a function
   * declaration or a variable initialized with one), any binding declared in a
   * module with a top-level 'use server' banner, or `.bind(...)` on either.
   */
  private isServerAction(node: ts.Expression): boolean {
    if (isUseServerFunction(node)) return true
    const expression = skipParentheses(node)
    if (
      ts.isCallExpression(expression) &&
      ts.isPropertyAccessExpression(expression.expression) &&
      expression.expression.name.text === 'bind'
    ) {
      return this.isServerAction(expression.expression.expression)
    }
    if (!ts.isIdentifier(expression) && !ts.isPropertyAccessExpression(expression)) return false
    const symbol = this.checker.getSymbolAtLocation(expression)
    if (symbol === undefined) return false
    const target =
      (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : this.checker.getAliasedSymbol(symbol)
    const declaration = target.valueDeclaration
    if (declaration === undefined) return false
    if (hasDirective(declaration.getSourceFile().statements, 'use server')) return true
    if (ts.isFunctionDeclaration(declaration)) return hasUseServerBody(declaration)
    // Only a function initializer: `const save = saveDraft` is not followed.
    return (
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      isUseServerFunction(declaration.initializer)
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
