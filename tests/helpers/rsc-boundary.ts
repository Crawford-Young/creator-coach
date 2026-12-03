import { readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

// The analyzer behind tests/unit/rsc-boundary.test.ts. Type-checked rather
// than regex: "an identifier bound to a function" is a question about types
// (a const arrow, a declared function, an imported helper, a spread object's
// members), and the checker answers it for every shape at once.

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

function hasUseClientBanner(sourceFile: ts.SourceFile): boolean {
  for (const statement of sourceFile.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break
    if (statement.expression.text === 'use client') return true
  }
  return false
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

  private isCallable(type: ts.Type): boolean {
    const nonNullable = this.checker.getNonNullableType(type)
    const parts = nonNullable.isUnion() ? nonNullable.types : [nonNullable]
    return parts.some((part) => part.getCallSignatures().length > 0)
  }

  private checkAttributes(tag: string, attributes: ts.JsxAttributes): void {
    for (const attribute of attributes.properties) {
      if (ts.isJsxSpreadAttribute(attribute)) {
        const spread = this.checker.getTypeAtLocation(attribute.expression)
        for (const member of this.checker.getPropertiesOfType(spread)) {
          const memberType = this.checker.getTypeOfSymbolAtLocation(member, attribute)
          if (this.isCallable(memberType)) {
            this.report(attribute, 'function-prop', `<${tag} {...} ${member.name}>`)
          }
        }
        continue
      }
      const initializer = attribute.initializer
      if (initializer === undefined || !ts.isJsxExpression(initializer)) continue
      if (initializer.expression === undefined) continue
      if (this.isCallable(this.checker.getTypeAtLocation(initializer.expression))) {
        this.report(
          attribute,
          'function-prop',
          `<${tag} ${attribute.name.getText(this.sourceFile)}>`,
        )
      }
    }
  }

  private checkChildren(tag: string, children: ts.NodeArray<ts.JsxChild>): void {
    for (const child of children) {
      if (!ts.isJsxExpression(child) || child.expression === undefined) continue
      if (this.isCallable(this.checker.getTypeAtLocation(child.expression))) {
        this.report(child, 'function-prop', `<${tag} children>`)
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
