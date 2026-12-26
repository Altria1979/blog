---
title: DeepSeek Harness の機能とアーキテクチャ
seoTitle: DeepSeek Harness のプラグイン構成と Python・Node.js アプリへの組み込み方
description: ファイル名を外部に送らずに、アシスタントは「Markdown の割合は？」にどう答えるのでしょうか。集計関数を Cordis のツールプラグインにして、Python や Node.js の既存のバックエンドに組み込みます。
date: 2026-12-26
category: 技术
tags: [DeepSeek, Agent, Cordis, Python, Node.js, MCP]
cover: /images/posts/deepseek-harness/cover-9247e36a.webp
coverPosition: top
coverFilter: brightness(0.82) saturate(1.08)
type: tech
locale: ja
translationKey: deepseek-harness
---

「資料ライブラリでいちばん多いのはどの形式のファイル？ Markdown は全体の何割？」

ライブラリの管理画面には、前からこの集計表があります。今度はチャットからも数字を確認できるようにして、割合を聞いた後で「残りはどんな形式？」と続けて質問できるようにします。ファイル名には顧客名が含まれることがあるため、モデルに送ってよいのはファイルの形式とそれぞれの件数だけです。

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（略称 `dsh`）は、DeepSeek がオープンソースで公開しているエージェントランタイムです。デスクトップアシスタントや Web ワークスペースとしてそのまま使えます。Python や Node.js のバックエンドから起動して、モデルへのリクエスト、ツールの実行、セッションの保存を任せることもできます。

この要件で一つ見落としやすい点があります。dsh では最小構成を選んでも、モデルはシェルコマンドの実行を要求できます。数字しか返さないツールを追加しても、ディレクトリの中身を一覧できるシェルが残っていれば、そこからファイル名を読み取れてしまいます。

そこで、今回は設定を 2 か所変更します。**既存の集計関数をツールとして登録し、このアシスタントのツール一覧からシェルと画像読み取りツールを外します。** どちらにも dsh のプラグインの仕組みを使います。

## 既存の集計関数から始める

[サンプルプロジェクトをダウンロード](/examples/deepseek-harness/examples.zip)して展開し、`examples` ディレクトリに移動します。この記事では開発者プレビュー版の [dsh 0.3.0-rc.2](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2) を使います。macOS や Linux では Node.js 24.22.3 がおすすめです。別のバージョンを使う場合は、先に [CLI のバージョン要件](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/apps/cli/package.json)を確認してください。

```bash
node stats.mjs
```

このコマンドで使うのは Node.js の標準ライブラリだけで、API キーは不要です。`sample/` に入っている 4 件のファイルの集計結果は次のとおりです。

```json
{".md":2,".csv":1,".py":1}
```

Markdown が 2 件、CSV と Python が 1 件ずつ。ちょうど半分が Markdown です。ここで使う関数はディレクトリエントリを読むだけで、ファイルは開きません。

拡張子も、外に出してよいものを選ぶ必要があります。たとえば `見積書.取引先A` を最後のドットで区切ると、「取引先A」が拡張子になってしまいます。サンプルでは既知の 6 形式だけを個別に返し、それ以外はすべて「その他」にまとめます。

::folding{title="集計関数 stats.mjs を見る"}
```javascript [stats.mjs] wrap
import { readdir } from 'node:fs/promises'
import { extname } from 'node:path'

const formats = new Set(['.md', '.csv', '.py', '.pdf', '.docx', '.xlsx'])

export async function countExtensions(directory) {
  const files = await readdir(directory, { withFileTypes: true })
  const counts = Object.create(null)
  for (const file of files) {
    if (!file.isFile() || file.name.startsWith('.')) continue
    const ext = extname(file.name).toLowerCase()
    const type = formats.has(ext) ? ext : 'その他'
    counts[type] = (counts[type] ?? 0) + 1
  }
  return counts
}

if (import.meta.main) {
  const directory = process.argv[2] ?? new URL('./sample/', import.meta.url)
  console.log(JSON.stringify(await countExtensions(directory)))
}
```

この関数が数えるのはディレクトリ直下の通常ファイルだけです。隠しファイル、サブディレクトリ、シンボリックリンクは除外します。手元のディレクトリで試すには、`node stats.mjs ../reports` のようにコマンドの末尾にパスを付けます。
::

画面に割合を一つ表示するだけなら、バックエンドで計算すれば十分です。チャットの場合は、今の質問に答えるには何を調べればよいか、前回の結果をそのまま使えるのはどんなときかも判断する必要があります。ここからはその判断を dsh に任せます。

## システム構成とプラグインの動く場所

![デスクトップ、Web、コマンドライン、SDK のどこからでも dsh を使えます。図は役割ごとにまとめたもので、実行ループとセッションログもプラグインが提供します。](/figures/deepseek-harness/system.webp)

既存の Web サイトにこのアシスタントを組み込んでも、ブラウザの接続先は引き続き自分たちのバックエンドです。バックエンドはユーザーが閲覧できるライブラリを確認してから、SDK 経由で dsh の子プロセスを起動します。**集計プラグインが動くのは、この子プロセスの中です。** サービスをサーバーにデプロイすれば、プラグインが読むディレクトリもサーバー上のものになります。

図にある **Cordis** は dsh が使っているプラグインフレームワークです。あるプラグインがサービスを提供し、別のプラグインがそのサービスへの依存を宣言できます。たとえば、ツールレジストリは利用可能なツールを管理します。集計プラグインはレジストリの準備が整うのを待って `count_extensions` を登録し、モデルが実際に集計を要求したところで、実行ループがレジストリからそのツールを探し出します。

ここでは 2 通りの連携方法を使い分けます。クエリには結果が必要なので、プラグインからサービスを直接呼び出します。画面側で「今どのツールが呼ばれたか」を知りたいだけなら、イベントを購読すれば十分です。将来、Web ページの代わりに定期実行タスクから呼び出すようになっても、集計関数はそのまま使えます。[公式のアーキテクチャドキュメント](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/architecture.zh.md)には、モデルアダプター、セッションログ、実行ループの組み合わせ方も載っています。

### 起動時のプロファイルとセッションのプリセット

この違いはワークスペースを開くとよくわかります。先に画面を試したい場合は、[デスクトップ版](https://www.deepseek.com/zh/harness/)をダウンロードするか、次のコマンドで Web 版を起動してください。後半の SDK のサンプルは単独でも動きます。

```bash
npx @deepseek-ai/dsh@0.3.0-rc.2 web
```

案内に沿ってモデルを設定し、公開してもよいサンプルディレクトリをワークスペースに選びます。新しいセッションを作成すると、「チャット」「標準」「最小」などの選択肢が出てきます。プリセットを切り替えて、アシスタントが使えるツールを見比べてみてください。

![Web ワークスペースの 5 種類のプリセット。「最小」でもシェルと画像読み取りツールは残ります。](/figures/deepseek-harness/modes.webp)

「チャット」では、アシスタントが Web ページを検索して内容を読めます。「最小」はツールの数こそ少ないものの、シェルコマンドでファイルを変更できます。この違いを理解するには、次の 2 つの用語を区別しておくと便利です。

- **Profile** は dsh のプロセスを起動するときに選ぶ設定です。Web インターフェース、モデルサービス、ツール一式など、読み込むプラグインのまとまり（Bundle）を指定します。
- **Preset** はエージェントごとに選ぶプリセットです。プリセットに対応したプロセスなら、同じワークスペースで指示やツールが異なるセッションをいくつも開けます。[ツールのスコープ](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/core/scope/README.zh.md)によっては、グローバルに登録されたツールもエージェントから見えます。

Web 版のメニューにある「最小」は Preset で、この後使う `sdk-minimal` は独立した Profile です。名前は似ていますが、一方の設定を変えても、もう一方には自動で反映されません。

| バックエンドでやりたいこと | 出発点にする Profile |
| --- | --- |
| 既存アプリに特定の業務用ツールをいくつか追加する | [`sdk-minimal`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-minimal/README.zh.md) を使い、必要に応じて既定のツールを調整します |
| 既存のプロジェクト用ツール、スキル、バックグラウンドジョブ、サブエージェントを使う | [`sdk`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-app/README.zh.md) |
| Web 版と同じ 5 種類のプリセットをユーザーが切り替えられるようにする | [`sdk-preset`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-preset/README.zh.md) では新規セッションの既定値が「標準」になります |
| スクリプトでタスクを一度だけ実行し、結果を出力して終了する | [`headless`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/headless/README.zh.md) に `--json` を付けるとイベントを 1 行ずつ読めます |

Web 版の[モデル設定](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/guide/providers.zh.md)では DeepSeek、OpenAI、Anthropic などのサービスを選んだり、独自のゲートウェイを設定したりできます。この記事で使う `sdk-minimal` には DeepSeek アダプターが付属しています。社内ゲートウェイが別のプロトコルを使っている場合は、それに対応したモデルアダプターも設定してください。モデル名だけを変更してもリクエストのプロトコルは変わりません。

## dsh に独自のツールを追加する

`examples` ディレクトリに戻り、ランタイム、Node.js クライアント、ツール開発用パッケージをインストールして、今回の起動に使う設定を生成します。

```bash
npm ci
node setup.mjs
```

### Cordis に集計関数を登録する

`plugin.mjs` を開くと、名前が 2 つ出てきます。`extension-counter` は Cordis のプラグイン名、`count_extensions` はモデルから見えるツール名です。1 つのプラグインで複数のツールを登録できます。

```javascript [plugin.mjs] wrap
import { isAbsolute } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { countExtensions } from './stats.mjs'

export const name = 'extension-counter'
export const inject = ['tools']

export function apply(ctx, { directory }) {
  if (!isAbsolute(directory)) throw new Error('集計対象のディレクトリを絶対パスで指定してください')

  ctx.tools.register(defineTool({
    name: 'count_extensions',
    description: 'ライブラリ直下の隠しファイルを除く通常ファイルを形式別に集計します。一覧にない形式は「その他」にまとめます。',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      try {
        const counts = await countExtensions(directory)
        return JSON.stringify(counts)
      } catch {
        throw new Error('ライブラリの集計に失敗しました。データソースを確認してください。')
      }
    },
  }))
}
```

`inject = ['tools']` は、このプラグインがツールレジストリに依存することを宣言します。レジストリの準備が整うと、Cordis が `apply` を呼び出します。`ctx` は Cordis がプラグインに渡すコンテキストで、プラグインはこれを通じて他のサービスにアクセスします。`ctx.tools.register(...)` でツールの用途、パラメーター、実行方法を登録します。

**登録時にはディレクトリを読みません。** モデルが `count_extensions` を要求した段階で、初めて dsh が `execute()` を呼び出します。ここで集計結果を JSON 文字列に変換し、`output.render` がその文字列をモデルに渡します。パラメーターの検証と戻り値の形式については、[公式のツールプラグインの例](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/develop/basic/tool.zh.md)も参考になります。

ライブラリはすでにユーザーが選んでいて、バックエンドは集計範囲を把握しています。そこで `parameters` は空にしておきます。モデルは集計を要求できますが、リクエストで別のディレクトリを指定することはできません。

### ツールを一つ追加するだけでは足りない理由

`setup.mjs` が生成する `cordis.yml` は **Patch** と呼ばれる設定ファイルです。起動時に Profile に重ねて適用します。下の例ではローカル環境の絶対パスを仮のパスに置き換えています。ダウンロードしたサンプルでは実際の値が自動生成されます。

```yaml [cordis.yml] wrap
- id: persistent-bash
  disabled: true
- id: persistent-pwsh
  disabled: true
- id: tool-fs
  disabled: true
- id: sandbox-policy
  config:
    mode: read-only
- insert:
    - id: extension-counter
      name: "/app/examples/plugin.mjs"
      config:
        directory: "/app/examples/sample"
```

最初の 2 項目で Bash と PowerShell をそれぞれ無効にし、3 番目の項目でこの構成の画像読み取りツールを無効にします。`sdk-minimal` では[既定で強い権限を持つシェルと画像読み取り機能が使えます](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-minimal/README.zh.md)。サンドボックスを読み取り専用にしただけでは、シェルからファイル名を一覧できる場合があります。そこで、まず不要なツールを外し、ファイルへの書き込みを制限したうえで、最後に `insert` で集計プラグインを追加します。

`apply(ctx, { directory })` の `directory` は、最後の `config` から渡されます。別のディレクトリ、たとえば `examples` と同じ階層にある既存の `reports` を調べるには、`node setup.mjs ../reports` を実行します。次に起動したプロセスから新しいデータソースが使われます。サンプルディレクトリに戻すときは、もう一度 `node setup.mjs` を実行します。

このバージョンでは `id` を指定して既存の項目を上書きすると、後から書いた `config` が[元の値を丸ごと置き換えます](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/develop/basic/publish.zh.md)。フィールド単位ではマージされません。プラグインのパラメーターを変更する前に、元の設定に残しておくべき値がほかにないか確認してください。

`stats.mjs` は Node.js の `readdir` を直接呼び出します。どのディレクトリを読めるかは、dsh を実行する OS のアカウント次第です。dsh の[プロセスサンドボックス](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/sandbox.zh.md)が任意のプラグインコードに自動で適用されるわけではありません。信頼できるプラグインだけを読み込み、プロセスに付与するファイルアクセス権も必要最小限に抑えてください。

## Python や Node.js から問い合わせる

![どちらの SDK も dsh を子プロセスとして起動し、標準入出力を通じて JSON-RPC メッセージをやり取りします。](/figures/deepseek-harness/sdk.webp)

Python のバックエンドでは公式の Python SDK をそのまま使えます。このプラグインのために Node.js のサービスを別に立てる必要はありません。どちらの SDK も dsh を起動でき、プラグインは dsh のプロセス内で動きます。今回は先ほど npm でインストールしたランタイムを両方の言語で共用します。

[DeepSeek の API キー](https://platform.deepseek.com/api_keys)を用意します。Bash か Zsh で次の 1 行を実行し、キーを貼り付けて Enter を押してください。入力した文字は画面に表示されません。

```bash wrap
read -rs DEEPSEEK_API_KEY && export DEEPSEEK_API_KEY
```

次のクライアントのどちらかを選んでください。ダウンロードしたスクリプトの質問文は中国語ですが、ここでは日本語に訳しています。どちらも既定で [`deepseek-flash`](https://api-docs.deepseek.com/zh-cn/quick_start/pricing) を使い、モデルの呼び出しには料金がかかります。まずはサンプルデータで試してください。質問やツールの結果に加えて、セッションの作業ディレクトリなどのコンテキストもモデルに送られる場合があります。

::tab
---
tabs: [Python, Node.js]
active: 1
---
#tab1
Python 3.10 以降を使い、`examples` ディレクトリで次のコマンドを実行します。ここでは `dsh_bin` で既存のランタイムを指定するので、追加でインストールするのは [Python クライアント](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/python/sdk/README.zh.md)と検証用の依存パッケージだけです。

```bash wrap
python3 -m venv .venv
. .venv/bin/activate
python -m pip install pydantic==2.14.4
python -m pip install --no-deps deepseek-harness-sdk==0.3.0rc2
python client.py
```

`client.py` の全コードです。`DeepSeekHarness` は公式 SDK が提供するクラスで、`ask` はこのサンプルで用意したラッパー関数です。既存の Python のルートから `from client import ask` でインポートできます。

```python [client.py] wrap
import os
from pathlib import Path

from deepseek_harness import DeepSeekHarness

root = Path(__file__).resolve().parent


def ask(question, saved_id=None, on_progress=None):
    def progress(notification):
        if notification.method == "session.event" and on_progress:
            event = notification.payload["event"]["type"]
            if event in ("tool/call", "tool/result"):
                on_progress(event)

    with DeepSeekHarness(
        profile="sdk-minimal",
        cwd=str(root / "workspace"),
        dsh_bin=str(root / "node_modules/.bin/dsh"),
        dsh_home=str(root / ".dsh-home"),
        patches=(str(root / "cordis.yml"),),
        model=os.getenv("DSH_MODEL", "deepseek-flash"),
    ) as harness:
        session = (harness.resume_session(saved_id) if saved_id is not None
                   else harness.start_session())
        result = session.run(question, on_notification=progress)
        if result.finish_reason != "completed":
            raise RuntimeError(result.finish_reason)
        return {"sessionId": result.session_id, "answer": result.final_response}


if __name__ == "__main__":
    first = ask("count_extensions を呼び出して、拡張子ごとのファイル数を一覧にしてください。", on_progress=print)
    print(first["answer"])
    second = ask(
        "再集計せず、前回の結果だけを使ってください。いちばん多い形式は何ですか？ 全体の何パーセントですか？",
        first["sessionId"],
        on_progress=print,
    )
    print(second["answer"])
```

#tab2
先ほどの `npm ci` で [TypeScript SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/client/README.zh.md) はすでにインストール済みです。`examples` ディレクトリでクライアントを直接実行します。

```bash
node client.mjs
```

`client.mjs` の全コードです。`DeepSeekHarness` は公式 SDK のクラスです。別の ES モジュールからサンプルのラッパー関数を使うには、`import { ask } from './client.mjs'` でインポートします。

```javascript [client.mjs] wrap
import { join } from 'node:path'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

const root = import.meta.dirname
const workspace = join(root, 'workspace')

export async function ask(question, savedId, onProgress) {
  const harness = new DeepSeekHarness({
    profile: 'sdk-minimal',
    cwd: workspace,
    processCwd: workspace,
    dshHome: join(root, '.dsh-home'),
    patches: [join(root, 'cordis.yml')],
    model: process.env.DSH_MODEL || 'deepseek-flash',
  })
  function onNotification({ method, params }) {
    if (method !== 'session.event') return
    const type = params.event.type
    if (type === 'tool/call' || type === 'tool/result') onProgress?.(type)
  }

  try {
    const session = savedId == null
      ? harness.session()
      : await harness.resumeSession(savedId)
    const result = await session.run(question, { onNotification })
    if (result.finishReason !== 'completed') throw new Error(result.finishReason)
    return { sessionId: result.sessionId, answer: result.finalResponse }
  } finally {
    await harness.close()
  }
}

if (import.meta.main) {
  const first = await ask('count_extensions を呼び出して、拡張子ごとのファイル数を一覧にしてください。', null, console.log)
  console.log(first.answer)
  const second = await ask(
    '再集計せず、前回の結果だけを使ってください。いちばん多い形式は何ですか？ 全体の何パーセントですか？',
    first.sessionId,
    console.log,
  )
  console.log(second.answer)
}
```
::

最初の質問ではツールを呼んで形式別の件数を出すように、2 回目は前回の結果だけを使うように明示しています。サンプルディレクトリの Markdown は 2 件で、全体の 50% です。どちらの呼び出しでもツールのイベントがあれば出力します。2 回目の質問で再び `tool/call` が出たら、モデルがもう一度ツールの実行を要求したということです。答えが同じというだけでは、再集計したかどうかは判断できません。

スクリプトは 1 回目と 2 回目の間で、あえて dsh のプロセスを終了させています。2 回目に渡すのは新しい質問と前回返ってきた `sessionId` だけで、質問文に集計結果を書き足してはいません。続けて質問できるのは、dsh がセッションを保存しているからです。

### 3 つのディレクトリを取り違えるとどうなるか

| 設定 | 用途 | この例での指定先 |
| --- | --- | --- |
| `config.directory` | 集計プラグインが実際に読むデータソース | `sample/` |
| `cwd` | 今回のセッションでエージェントが使う作業ディレクトリ | `workspace/` |
| `dsh_home` または `dshHome` | dsh の設定とセッション履歴の保存先 | `.dsh-home/` |

`cwd` をレポート用のディレクトリに変えたのに Markdown が 2 件のままなら、理由は表の 1 行目にあります。集計プラグインが読むのは、起動時のパッチから渡された `directory` です。一方、`dshHome` を変えると、セッション ID を覚えていても、新しいプロセスから元の会話を見つけられないことがあります。

もう一つ見落としやすいのが `patches` です。`setup.mjs` の役割はファイルを書き出すところまでです。SDK の起動時に `cordis.yml` のパスを渡して初めてパッチが適用されます。この指定を忘れると dsh はいつもどおり起動しますが、`count_extensions` は登録されません。

## 既存の業務システムに集計機能を組み込む

ユーザーがライブラリで会話番号 42 のチャットにメッセージを送ったとします。ブラウザが送信するのは、質問と業務システム側の会話 ID だけで十分です。バックエンドはログイン中のユーザーをもとに会話 42 にひもづくライブラリを調べ、現在も閲覧権限があることを確認したうえで、どの dsh セッションを使うか決めます。

### 既存の集計 API をそのまま使う

`countExtensions` でディレクトリを読んでいるのは、手元のパソコンだけでサンプルを動かせるようにするためです。実際のライブラリでは、ファイル形式をすでにデータベースに保存していることがよくあります。ファイルのテーブルに `library_id` と `extension` の 2 列があれば、既存の集計 API は次のクエリを一度実行するだけかもしれません。

```sql [ライブラリサービスの集計クエリ] wrap
SELECT CASE
         WHEN LOWER(extension) IN ('.md', '.csv', '.py', '.pdf', '.docx', '.xlsx')
           THEN LOWER(extension)
         ELSE 'その他'
       END AS file_type,
       COUNT(*) AS file_count
FROM documents
WHERE library_id = :library_id
GROUP BY 1
```

ここでは拡張子がドット付きで、1 行が 1 件の文書を表すとします。`library_id` は業務サービスが権限を確認してからバインドします。クエリが返すのは表示が許可された形式と件数だけで、途中でファイル名をモデルに送る必要はありません。

データベースに切り替えたら、`setup.mjs` で `realpath` や `stat` を使ってディレクトリを検査する必要はなくなります。パッチの `config.directory` をサーバー側で決めた `config.libraryId` に置き換え、プラグインでは `apply(ctx, { libraryId })` でこの ID を受け取ります。ローカルパスのチェックを削除し、ツールの説明を「現在のライブラリの文書数を形式別に集計します」に変更します。

プロジェクト内の `reports` クライアントから上の集計 API を呼べるなら、プラグインの `execute` を次のように書き換えられます。

```javascript [plugin.mjs · 既存のライブラリサービスを使う場合] wrap
async execute() {
  try {
    const rows = await reports.countByExtension(libraryId)
    return JSON.stringify(Object.fromEntries(
      rows.map(row => [row.file_type, Number(row.file_count)])
    ))
  } catch {
    throw new Error('現在、ライブラリの集計結果を取得できません。')
  }
}
```

`parameters: {}` は引き続き空にしておきます。ユーザーが「PDF だけなら？」と質問するのに、ライブラリを選ぶ権限までモデルに渡す必要はありません。ライブラリサービスはクエリのたびに呼び出し元の権限を確認します。API がタイムアウトしたりアクセスを拒否したりした場合は、内部アドレスや認証情報を含まないエラーメッセージをモデルに返します。例外を空の結果に置き換えてしまうと、モデルは「ライブラリにファイルが 1 件もありません」と答えかねません。

### 業務システムの会話と dsh のセッションを対応付ける

サンプルの `ask` は `sessionId` と `answer` を返します。Python のバックエンドを例に、既存のルートで使ってみます。ここでの `conversations` は業務システム側のデータアクセス層です。会話ごとに閲覧権限のあるライブラリが一つだけひもづいていて、実行環境はそのライブラリに合わせて設定済みとします。

```python [ルートの実装例 · セッションの対応関係をサーバーに保存する] wrap
from client import ask

def reply(user, conversation_id, question, push):
    chat = conversations.get_authorized(user, conversation_id)
    result = ask(question, chat.dsh_session_id, on_progress=push)
    conversations.save_session_id(chat.id, result["sessionId"])
    return {"answer": result["answer"]}
```

最初のリクエストでは `dsh_session_id` が空なので、SDK がセッションを作成します。2 回目は元の ID を取得してから `resume_session(id)` を呼び出します。Node.js なら `await harness.resumeSession(id)` に相当します。同じプロセスを使い続けるなら、現在のセッションオブジェクトを保持しておけば、毎回プロセスを起動してプラグインを読み込むコストを省けます。

**ライブラリを切り替えるときは、セッションも切り替えます。** たとえばユーザーが A から B に移ったときに、プラグインのデータソースだけを変更すると、履歴には A の集計結果が残ります。次の質問で「さっきの結果」に言及した途端に、モデルが 2 つのライブラリの数字を混同するかもしれません。

配布しているサンプルは、信頼できるワークスペースを一つだけ使う前提で、`setup.mjs` は毎回同じ設定ファイルを上書きします。複数人が同時に使う環境では、リクエストごとにこのファイルを書き換えないでください。権限の範囲ごとに設定と実行用ディレクトリを分け、同じセッションに届いたメッセージはキューに入れて順番に処理できます。会話 ID はレコードを探すためのものです。会話の閲覧、追加の質問、タスクの停止のたびに権限を確認してください。

### 画面に進捗を表示し、バックエンドで承認を処理する

SDK は標準入出力（stdio）を通じて、子プロセスと双方向に [JSON-RPC メッセージ](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/protocol/README.zh.md)をやり取りします。`run()` を呼び出した後、バックエンドは最終結果を待ちながら `session.event` 通知を受け取れます。サンプルでは進捗を `tool/call` と `tool/result` の 2 つのイベント名に絞って、`on_progress` または `onProgress` に渡しています。上の例の `push` を使えば、SSE で画面に配信できます。

呼び出しごとの成否を表示したい場合は、クライアント側でイベント名と一緒に結果も保持します。元のイベントは Python なら `notification.payload["event"]`、Node.js なら `params.event` から取得します。呼び出し記録の `data.callId` と結果の `data.message.toolCallId` を照合してから、`data.message.isError` を読みます。`completed` はそのターンが正常に終わったという意味で、モデルがツールを一度も呼ばずに回答した可能性もあります。

集計プラグインは照会しか行わないので、承認画面は出ません。将来「レポートの公開」のような書き込み操作を追加するなら、承認に対応した構成で [`approval/request`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/client/README.zh.md) を扱えます。これは逆に dsh からバックエンドへ送られてくるリクエストです。バックエンドは `run()` が終わる前に権限のある人に操作の確認を依頼し、その判断を dsh に返す必要があります。最終回答が届いてから承認を処理しようとすると、お互いに待ち続けることになります。

## Agent Loop はクエリをどう処理するか

質問が一つでも、モデルにはリクエストが 2 回届くことがあります。1 回目はユーザーの質問とツールの説明を受け取り、`count_extensions` を呼ぶと決めます。3 形式の集計結果をモデルが初めて見るのは 2 回目です。

![Agent Loop がコンテキストを組み立て、モデルにリクエストを送ります。ツール呼び出しがあればツールを実行し、結果を書き戻してから次の動作を決めます。](/figures/deepseek-harness/runtime-loop.webp)

dsh では、入力を受け取ってから一連の作業が終わるまでを **Turn（ターン）** と呼びます。モデルへのリクエスト 1 回と、そこから発生するツール呼び出しを合わせたものが **Step（ステップ）** です。先ほどの最初の質問は 1 ターンで、その中に 2 ステップあります。続けて Markdown の割合を尋ねると、次のターンが始まります。前のターンの集計結果がコンテキストに残っていれば、モデルはそのまま回答できます。

この一連の処理を進める [Agent Loop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/agent-lifecycle.zh.md) も Cordis プラグインです。ステップの最初に、そのステップで使うモデルとツール一覧を決めてから、指示、プロジェクトのコンテキスト、過去のメッセージを組み立てます。モデルが回答を生成している間に新しく登録されたツールは、次のステップから選択の候補になります。同じステップ内のリトライでは、最初に選んだモデルとツールを引き続き使います。詳しくは[ステップとリトライの仕組み](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/architecture.zh.md#turn-flow)を参照してください。

### プラグインが操作を止められるのはどの時点か

集計機能を「週報を作成して公開する」ところまで拡張すると、照会と公開では必要な権限が変わります。照会はそのまま実行できても、公開する前には人に目を通してもらいたいところです。このチェックはツールの実行前に入れます。

![まず呼び出し要求をセッションに記録します。ポリシー上、承認が必要な場合はユーザーの判断を待ち、実行結果または拒否の理由を記録します。](/figures/deepseek-harness/guards.webp)

| プラグインでやりたいこと | 適した処理のタイミング |
| --- | --- |
| 公開前に権限を確認し、必要なら拒否する | [`tools/pre-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/tool-execution-pipeline.zh.md) で実行の可否の判断に加わります |
| ワークスペースの表示を処理中と待機中で切り替える | `agent/status` で現在の状態を監視します |
| そのときの実行過程を再現する | `session/event` を購読し、セッションに記録済みの `tool/call` と `tool/result` を読みます |

記録済みのイベントを購読するだけのプラグインでは、「公開しようとしている」とわかっても、公開してよいかどうかの判断には関われません。人の確認が必要な操作では、[承認ポリシー](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/approval.zh.md)の `ask` で確認を求めることができ、`never` ならそのような要求を拒否します。コマンドが実際に書き込めるファイルを制限するには、実行環境の権限設定も必要です。

1 ステップの中で複数の集計を同時に要求することもあります。[ツールスケジューラー](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/tools.zh.md)は並列実行可能と指定された呼び出しを同時に実行します。排他的に実行する操作が来たら、先行する呼び出しが終わるまで待ちます。各ツールの実行時間に差があっても、結果はモデルが呼び出しを要求した順に書き戻されます。

## 昨日も 50%、今日も 50% なのはなぜか

`sample/` に `more.md` を 1 件追加して、`node stats.mjs` を実行します。これで 5 件中 3 件が Markdown になり、割合は 60% に変わります。`client.py` か `client.mjs` をもう一度実行すると、新しいセッションが作られ、最初の質問でこの新しい数字が返ってきます。

昨日のセッションを再開して「さっき計算したら何パーセントだった？」とだけ聞いたのなら、50% という答えはもっともです。今の割合を知るには、ツールをもう一度呼ぶ必要があります。**セッションを再開すると前回調べた数字は戻ってきますが、データは自動で更新されません。**

![リアルタイムの進捗とセッション履歴。画面には生成中の内容をすぐに表示でき、セッションを開き直すと保存済みの記録が読み込まれます。](/figures/deepseek-harness/session.webp)

[Session](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/session.zh.md) は会話の内容を順番に追記していくログです。ユーザーの入力、モデルの回答、ツール呼び出しとその戻り値が記録されます。`sdk-minimal` では、これらを `.dsh-home/sessions/` 以下に保存します。プロセス終了後は再開用の API がここから履歴を読み戻します。実行中だったシェルやバックグラウンドプロセスまで復元されるわけではありません。

画面では去年の長いレポートを展開して読めるのに、その中のある 1 行をモデルに聞いても答えられないことがあります。画面からはセッションログ全体を参照できますが、モデルが毎回受け取るのは、そこから選ばれたコンテキストです。[コンテキストの圧縮](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/compaction.zh.md)が有効だと、古いツール出力が切り詰められたり、以前のやり取りが要約だけになったりします。後から検証する必要がある業務上の数字については、集計 API から集計日時とデータのバージョンも一緒に返すとよいでしょう。

昨日の集計結果をもとに週報を 2 パターン下書きしたければ、その地点から新しいセッションを分岐させられます。それ以降の履歴は別々に追記されますが、作業ディレクトリは共通のままかもしれません。両方でファイルを書き出す場合は、出力先のパスを分けてください。

::folding{title="タスクの途中でプラグインに新しいメッセージが届いたら"}
dsh の[受信箱](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/core.zh.md)は入力を 3 種類に分けています。たとえばレポートシステムから「今日のデータは正午の分までしか更新されていません」と急に連絡が入ったとします。`inject` を使うと、次のモデルリクエストにこの情報を背景として加えられます。待機中のエージェントがこれで動き出すことはありません。

集計基準を今すぐ変更してほしいとユーザーに頼まれたら、`steer` で次に入力を受け取れるステップへ指示を渡します。現在の作業が終わってから始めたいことは、`followup` で次のターンのキューに入れます。追加のメッセージを送っても、実行済みの操作は取り消されません。
::

## 集計ツールから定期配信の週報へ

ライブラリに関する質問に答えるだけなら、ここまでのプラグインで十分です。毎週レポートを自動送信するところまで広げると、dsh のほかのプラグインも少しずつ使うようになります。`sdk-minimal` は以下の機能をすべて標準で読み込むわけではありません。`sdk` や Web ワークスペースの構成をもとに、必要なものを選んでみてください。

### どんな処理をプラグインにするか

週報に載せる項目や集計日時の書き方は [Skill](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/skills.zh.md) にまとめておけば、チームで同じ作業手順を使い回せます。ライブラリに [MCP（Model Context Protocol）](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/mcp.zh.md) 経由で利用できる、権限要件を満たした集計ツールがすでにあるなら、そのサービスに接続するだけで済みます。Cordis プラグインの出番は、今回のように既存の関数をネイティブツールとして登録したり、公開前にチェックを加えたりするときです。

レポートを作るたびに複数のクエリ結果をその場で組み合わせることが多ければ、[PTC（プログラムによるツール呼び出し）](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/core/tool-registry-ptc/README.zh.md) も使えます。モデルが `run_code` 経由でプログラムを送ると、そのプログラムがツールを呼び出し、グループ化や並べ替えを行い、最後に集計結果だけをモデルに渡します。ファイル数を数えるような定型処理は、サーバー側で行うほうが簡単です。機密データはツールが結果を返す前に取り除いてください。モデルが書いたプログラムに機密保持を任せることはできません。

### 定期実行、バックグラウンド処理、長期目標

毎週月曜の朝 9 時に週報を作るなら、[Schedule](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/guide/schedule.zh.md) を使ってその時刻にセッションへ指示を届けます。管理画面で「配信済み」と表示されても、まだ週報を書き始めていないかもしれません。集計に 20 分かかる場合は、[Job](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/jobs/jobs-local/README.zh.md) で時間のかかるコマンドをバックグラウンド実行し、後からエージェントが出力を取得できます。既定のローカル Job は現在の dsh プロセスに依存しているため、サンプルのように `ask` のたびにプロセスを終了させる方法は使えません。

「すべてのカテゴリに説明が付くまでライブラリを整理する」といった目標は、一度の会話では達成できないかもしれません。[プランモード](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/plan.zh.md)で進め方を相談し、やることリストに進捗を記録します。[Goal](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/goal/goal-round-driver/README.zh.md) は自動継続を有効にすると、目標を達成するか、作業が行き詰まるか、ターン数の上限に達するまで、複数のターンにわたって作業を進められます。

### 複数のエージェントでどう分担するか

週報で「現在のファイルの内訳」と「今週の追加分」を両方確認したい場合は、2 つの調査を[サブエージェント](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/subagent.zh.md)に委任して、結果がそろったところでメインエージェントにまとめを書いてもらえます。今の集計プラグインでわかるのはディレクトリの現状だけです。今週何件増えたかを知るには、期間を指定できる集計 API も接続する必要があります。

![メインエージェントが作業を割り振って結果をまとめ、各サブエージェントが担当分を実行します。Team モードでは共有タスクボードも使えます。](/figures/deepseek-harness/team.webp)

2 つの調査が互いに独立しているなら、通常の委任で十分です。誰かが先に集計基準を確定しないとほかのメンバーが着手できない場合は、[Team](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/team/agent-team/README.zh.md) を有効にして、タスクの担当者、状態、依存関係を記録できます。このバージョンでは新規セッションの Team は既定でオフです。Web 版ではメインセッションのモデルメニューで「エージェントチームを使用」をオンにできます。担当を変更したら、該当するメンバーにも知らせてください。タスクボードを更新しただけでは、待機中のメンバーは作業を始めません。

毎週決まった手順で、並行してデータを調べ、結果をまとめ、最後に人のレビューに回すなら、[Workflow](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/workflow.zh.md) を使ってサブエージェントの起動順や完了を待つ順序をプログラムに書けます。レビュー担当者が最終的にどの版を見て、公開を承認したかどうかは、引き続き業務システム側で記録します。

冒頭のユーザーが「残りはどんな形式？」と続けて聞いたら、アシスタントは前回の結果を見て「CSV が 1 件、Python ファイルが 1 件です」と答えられます。ディレクトリからデータベースに移行しても、ツールの名前は `count_extensions` のままで、返すのも形式と件数です。変わるのはデータの取得先だけで、チャット画面も両言語のクライアントもそのまま使えます。
