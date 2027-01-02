<div align="center">
  <p>
    <img src="./apps/mobile/assets/glasscode-icon-prod.png" width="96" height="96" alt="trine ライトアイコン" />
    &nbsp;&nbsp;&nbsp;
    <img src="./apps/mobile/assets/trine-icon-dark.png" width="96" height="96" alt="trine ダークアイコン" />
  </p>
  <h1>trine</h1>
  <p><strong>あなたのコーディングエージェントとコンパニオンを、本物の Liquid Glass の向こう側へ。</strong></p>
  <p>
    <a href="https://github.com/pingdotgg/t3code">T3 Code</a> をベースにした、<strong>Android・iOS・iPadOS</strong> 向けの非公式オープンソースモバイルクライアント（旧 GlassCode）。Apple QuartzCore 準拠の Liquid Glass 光学シェーダー、フローティング Threebot コンパニオン、Tama3code BLE ワイヤレス OTA、マルチエージェント協調、GitHub Bento ダッシュボード、クロスデバイス・システムモニターを 1 つのアプリに凝縮しました。
  </p>
  <p>
    <a href="./README.md">English</a> · <strong>日本語</strong>
  </p>
  <p>
    <a href="https://github.com/lingmulongtai/trine/releases/latest"><img src="https://img.shields.io/github/v/release/lingmulongtai/trine?style=for-the-badge&amp;label=Release&amp;color=6E9BFF" alt="最新リリース" /></a>
    <a href="https://github.com/lingmulongtai/trine/releases"><img src="https://img.shields.io/github/downloads/lingmulongtai/trine/total?style=for-the-badge&amp;color=2F6BFF" alt="累計ダウンロード数" /></a>
    <img src="https://img.shields.io/badge/Android-8.0%2B%20%C2%B7%20AGSL%2013%2B-3DDC84?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Android 8.0+ / Android 13+ AGSL 屈折" />
    <img src="https://img.shields.io/badge/iOS%20%26%20iPadOS-TestFlight-111827?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="iOS & iPadOS TestFlight" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-lightgrey?style=for-the-badge" alt="MIT ライセンス" /></a>
  </p>
  <p>
    <a href="https://github.com/lingmulongtai/trine/releases/latest"><strong>最新 APK をダウンロード (v3.3.0)</strong></a>
    ·
    <a href="#動きで見る-trine">動作デモ</a>
    ·
    <a href="#フローティング-threebot-コンパニオン--bot-チャット">Threebot コンパニオン</a>
    ·
    <a href="#quartzcore-準拠の-liquid-glass--質感へのこだわり">Liquid Glass</a>
    ·
    <a href="#tama3code-ble-連携--ワイヤレス-ota">Tama3code OTA</a>
    ·
    <a href="#オリジナル-t3-code-と-trine-v310-の比較">UI 比較</a>
    ·
    <a href="#インストールビルド">インストール</a>
  </p>
  <br />
  <img src="./docs/readme/trine-hero.webp" width="100%" alt="trine v3.1.0 ショーケース：Look Studio、フローティング Threebot オーブ付き Chats、方向付き Liquid Glass Bot チャット" />
</div>

<br />

> [!IMPORTANT]
> **非公式コミュニティフォークに関する注意（[TRADEMARK.md](./TRADEMARK.md)）**
>
> **trine**（旧 GlassCode）は **T3 Code**（`pingdotgg/t3code`）の独立した非公式コミュニティフォークであり、**Ping Labs / T3 Tools とは一切提携・推奨・スポンサー関係にありません**。
> [TRADEMARK.md](./TRADEMARK.md) に従い、独自のブランド・`01` ロゴマーク・独立したパッケージ ID（既存環境からの上書きアップデート互換のため `com.lingmulongtai.glasscode` を維持）を使用しています。上流の著作権およびライセンス表記はすべて保持しています。

---

## 動きで見る trine

署名済み本番リリース版 **`trine v3.1.0`** を Android 15 で直接録画した無編集デモです。

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/demo-threebot-companion.webp" width="265" alt="Threebot オーブの iOS PiP ドラッグ、Look Studio 着せ替え、Bot チャットへの 0ms 遷移" /><br /><br />
      <strong>Threebot PiP コンパニオン &amp; Look Studio</strong><br />
      <sub>移動制限なしの iOS PiP 減衰ドラッグ、スキン＆表情のリアルタイム着せ替え、Bot チャットへの 0ms 直接遷移</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/demo-liquid-glass-tabs.webp" width="265" alt="Chats・GitHub・Usage・Settings を滑らかに切り替える Liquid Glass タブバーと統一 01 ヘッダー" /><br /><br />
      <strong>Liquid Glass タブバー &amp; 統一 <code>01</code> ヘッダー</strong><br />
      <sub>Chats / GitHub / Usage / Settings を横断するリアルタイム AGSL 屈折と、<code>Inter-Bold</code> 固定の統一ヘッダー</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/demo-ascii-glass.webp" width="265" alt="ASCII Animals ライブ背景のチョウを Liquid Glass カードとタブバーがリアルタイム屈折するデモ" /><br /><br />
      <strong>ASCII Animals 背景のリアルタイム屈折</strong><br />
      <sub>30fps で舞う ASCII チョウを Android ネイティブ <code>RenderNode</code> 経由で全カード・ヘッダー・タブ越しに光学屈折</sub>
    </td>
  </tr>
</table>

---

## フローティング Threebot コンパニオン & Bot チャット

常駐型の **[Threebot](https://threebot.dev/)** コンパニオンを常に 1 タップの距離に。通常のコーディング用スレッド一覧とはクリーンに分離しつつ、0ms の即時遷移と全面ネイティブ Liquid Glass で仕上げました。

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-bot-thread.webp" width="265" alt="方向付き非対称角丸の Liquid Glass ユーザー＆Bot バブルとフローティングオーブ" /><br /><br />
      <strong>方向付き Liquid Glass Bot チャット</strong><br />
      <sub>ユーザー側（右下 <code>6dp</code>）と Bot 側（左下 <code>6dp</code>）の非対称角丸ガラス吹き出し、中央に浮かぶオーブ＋ガラス名ピル、キャッシュによる 0ms 即時表示</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-look-studio.webp" width="265" alt="Look Studio のネイティブ Liquid Glass シート（スキン・猫耳・表情・サイズ調整）" /><br /><br />
      <strong>Look Studio（長押しで起動）</strong><br />
      <sub>8 種の質感スキン、滑らかな 96 分割の丸型／猫耳／たれ耳、24 表情、日英自然文カスタム、2 本指ピンチでのサイズ調整（44〜96dp）</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-new-bot.webp" width="265" alt="環境選択ピッカー付き New Bot Liquid Glass シート" /><br /><br />
      <strong>マルチマシン対応 New Bot 作成</strong><br />
      <sub>ゲートウェイ本体または連携済みの各リモート環境（<code>/api/machines</code>）を選んで、透過 Liquid Glass シートからそのまま Bot を新規作成</sub>
    </td>
  </tr>
</table>

- **iOS PiP 風の自由減衰ドラッグ**: 画面のどこへでも滑らかに移動でき、画面端を超えると自然なラバーバンド抵抗がかかり、指を離すと速度予測で左右端へソフトにスナップ（位置は永続化）。ドラッグ中の 3D 視線追従にも対応。
- **8 種のランダムタップ反応**: オーブをタップするたびに `wink` / `happy` / `cheeky` / `surprised` / `excited` / `curious` / `love` / `cat_purr` の表情＋固有マイクロモーションがランダム再生（常時ループなしの省電力設計）。
- **ホーム一覧との綺麗な棲み分け**: Bot の会話スレッドや Bot 専用プロジェクトはホームの Chats 一覧から自動的に非表示となり、開発スレッドと混ざりません。

---

## QuartzCore 準拠の Liquid Glass & 質感へのこだわり

Apple QuartzCore の光学モデルに迫る Android 13+ ネイティブ AGSL `RuntimeShader` エンジンを搭載し、iOS / iPadOS のネイティブ Liquid Glass と全画面・全シート・全コントロールで質感を揃えています。

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-ascii.webp" width="265" alt="ASCII チョウが Liquid Glass カードと丸型コンポーズボタンの背後で屈折する様子" /><br /><br />
      <strong>傾き連動縁光 &amp; ライブ背景屈折</strong><br />
      <sub>24 タップ Vogel ディスクブラー、角の 7 バンド分光色収差、端末の傾きに追従する縁光（静止時 0Hz スリープ）、日替わり Unsplash 壁紙＆30fps ASCII Animals 対応</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-appearance.webp" width="265" alt="外観設定画面（ライト／ダーク 01 アプリアイコン切替・アクセントカラー・コンポーザー演出）" /><br /><br />
      <strong>ライト／ダーク <code>01</code> アイコン &amp; 透明度調整</strong><br />
      <sub>Android（<code>activity-alias</code>）・iOS（<code>AppIconDark</code>）ともにアプリ内からアイコン切替可能。HEX 指定のアクセントカラーや <code>Regular / Clear</code> 連続透明度（0%〜100%）にも対応</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-seasons.webp" width="265" alt="四季物理コンポーザー設定画面（冬の積雪プレビュー）" /><br /><br />
      <strong>物理演算ベースの四季コンポーザー</strong><br />
      <sub><strong>冬</strong>は雪玉を転がして雪だるまを作成、<strong>春</strong>は草花をかき分け、<strong>夏</strong>は浅水波と小魚を揺らし、<strong>秋</strong>は紅葉を弾くインタラクティブ演出をコンポーザー内に搭載</sub>
    </td>
  </tr>
</table>

---

## Tama3code BLE 連携 & ワイヤレス OTA

Waveshare ESP32-S3 1.75 インチ丸型 AMOLED デスクコンパニオン **[Tama3code](https://github.com/lingmulongtai/Tama3code)** と **Bluetooth LE（BLE GATT）** で直接ペアリング。テザリングも PC 側ブリッジも不要です。

<table>
  <tr>
    <td align="center" width="36%" valign="top">
      <img src="./docs/readme/trine-tama3code.webp" width="265" alt="Tama3code Bluetooth ペアリングと自動ファームウェア更新・ワイヤレス BLE OTA 設定画面" />
    </td>
    <td width="64%" valign="top">
      <h3>スマホからハードウェアへ直結・ワイヤレス更新</h3>
      <pre>T3 Code Server(s) ◄── WS / RPC ──► trine (スマホ) ◄── BLE GATT ──► Tama3code (ESP32-S3)</pre>
      <ul>
        <li><strong>バックグラウンド常時同期</strong>: 各プロバイダーの使用量リミット・アクティブなチャット・オープン中の PR・通知を低消費電力 BLE ブリッジでデスク画面へ自動同期。</li>
        <li><strong>ハードウェア音声入力</strong>: Tama3code のマイク音声を IMA ADPCM で直接ストリーミングし、trine のライブ字幕とスレッド送信へ直結。</li>
        <li><strong>自動ファームウェア更新チェック</strong>: Tama3code 接続時に GitHub Releases の最新ファームウェアを自動確認し、更新があれば OS 通知＋Liquid Glass 更新シートでお知らせ。</li>
        <li><strong>スマホ経由のワイヤレス BLE OTA</strong>: 事前にスマホ側で <code>SHA-256</code> を検証したうえで BLE GATT 経由でそのまま書き込み（スライディングウィンドウ NAK 再送＆ESP-IDF デュアルパーティション自動ロールバック対応）。</li>
      </ul>
    </td>
  </tr>
</table>

---

## GitHub Bento・使用量リミット & ライブ・システムモニター

開発アクティビティ・AI サブスクリプション残量・接続 PC の稼働状況まで、フローティング Liquid Glass タブバーから 1 タップで確認できます。

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-github.webp" width="265" alt="GitHub Bento ダッシュボード（プロフィール・コミット数・コントリビューションカレンダー）" /><br /><br />
      <strong>ゼロ認証 GitHub Bento</strong><br />
      <sub>ペアリング済みサーバーの GitHub 認証を再利用（公開プロフィール自動表示にも対応）。7 日／30 日ペース比較・草カレンダー・アプリ内リポジトリ閲覧に加え、ヘッダーから <code>GitHub / Pull requests / Issues</code> を即切替</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-usage.webp" width="265" alt="使用量リミット画面（プロバイダー別カラーバー・ペース目盛り・推定残りトークン）" /><br /><br />
      <strong>全期間 Usage &amp; スマートリミット</strong><br />
      <sub><code>24h / 7d / 30d / 90d / All</code> のコスト・トークン・リミット集計に加え、経過ペース目盛り・推定残りトークン逆算・Gemini Helium 単価対応・方向付きローリング数値アニメを実装</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <img src="./docs/readme/trine-system-monitor.webp" width="265" alt="ライブ・システムモニター（CPU・メモリ・ストレージ・Wi-Fi・バッテリー・温度カード）" /><br /><br />
      <strong>クロスデバイス・システムモニター</strong><br />
      <sub>Windows PC・Apple Silicon Mac・Android・iOS のコア別 CPU・メモリ・GPU・ディスク・通信・バッテリー・温度をリアルタイム監視（最大半年間の履歴保存＆1 タップ PC クリーンアップ対応）</sub>
    </td>
  </tr>
</table>

---

## その他の主な機能

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>マルチモデル並列比較（Parallel Compare）</h3>
      複数プロバイダーから最大 4 モデルを選んで同時実行（よく使う組み合わせの保存・任意 Worktree 分離に対応）。1 枚の Liquid Glass 比較カードで出力を見比べ、気に入った回答を 1 タップで採用できます。
    </td>
    <td width="50%" valign="top">
      <h3>チームモード &amp; スタディスタジオ</h3>
      チャットモードを <strong>Standard / Team</strong>（ライター＋複数レビュアーがタイムライン上で協調）<strong>/ Study</strong>（Explain / Socratic / Exam / Deep dive の 4 スタイル、クイズ・フラッシュカード・音声レッスン付き）へワンタップ切替。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>端末単体ホスト &amp; オフライン音声入力</h3>
      PC なしでスマホ単体から各 AI サブスク／API（ChatGPT / Claude / Copilot / Grok / Gemini / OpenRouter）へ直結。内蔵 <code>transcribe.cpp</code> による完全オフライン音声入力や LAN/Tailscale QR 共有にも対応。
    </td>
    <td width="50%" valign="top">
      <h3>リッチ埋め込み・PPTX ステージ &amp; 点線キュー</h3>
      送信待ちキューや音声処理中をチャット末尾のインライン点線バブルで表示。X / Instagram / YouTube のネイティブプレビュー、専用 Liquid Glass 動画プレイヤー、座標再現 <code>.pptx</code> スライドビューアー、メディアギャラリーを内蔵。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>プライベート一時チャット</h3>
      メモリ・スキルへの書き込みを遮断した独立ワークスペースで、検証やちょっとした相談をワンタップで開始・一括削除できます。
    </td>
    <td width="50%" valign="top">
      <h3>署名済み自動アップデート</h3>
      <code>v*</code> タグごとに <code>SHA-256</code> 検証付きの署名 Android APK（アプリ内自動更新対応）と Xcode 26 による iOS / iPadOS TestFlight ビルドを自動配信します。
    </td>
  </tr>
</table>

---

## シームレスなタブレット & iPad 分割表示

横画面の 2 ペイン分割では、壁紙や **ASCII Animals** のライブ背景が左右ペインを継ぎ目なく横断。全幅対応の四季コンポーザーと、設定から選べる `Left / Right` サイドバー配置を備えています。

<div align="center">
  <img src="./docs/readme/trine-tablet-split.webp" width="840" alt="trine v3.1.0 タブレット横画面 2 ペイン分割表示（連続 ASCII 背景＋全幅冬雪コンポーザー）" />
</div>

---

## オリジナル T3 Code と trine (`v3.1.0`) の比較

同じショーケース環境（`Moonbase Terminal` / `Suspense Station` / `Kernel Cabin`）で並べて撮影した比較です。

<table>
  <thead>
    <tr>
      <th width="16%">画面</th>
      <th width="42%">オリジナル T3 Code</th>
      <th width="42%">trine v3.1.0 (Liquid Glass)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>
        <strong>Threads / Chats</strong><br />
        <sub>統一 <code>01</code> ブランドヘッダー、プロジェクト折りたたみ、フローティング Threebot オーブ、Liquid Glass タブバー</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-threads.webp" width="240" alt="オリジナル T3 Code スレッド一覧" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-chats.webp" width="240" alt="trine v3.1.0 Chats 一覧" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Thread &amp; Composer</strong><br />
        <sub>方向付き Liquid Glass 吹き出し、固定ガラスヘッダー、接続マシンピル、透過コンポーザー</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-thread.webp" width="240" alt="オリジナル T3 Code スレッド画面" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-thread.webp" width="240" alt="trine v3.1.0 コーディングスレッド画面" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Review Changes</strong><br />
        <sub>固定 Liquid Glass ヘッダー下の高コントラスト・ダーク差分ビューアー</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-review.webp" width="240" alt="オリジナル T3 Code 差分レビュー画面" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-review.webp" width="240" alt="trine v3.1.0 差分レビュー画面" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Environments</strong><br />
        <sub>接続中の Mac・PC・スマホを正面スタジオ筐体写真で並べるガラス Bento タイル</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-environments.webp" width="240" alt="オリジナル T3 Code 環境一覧" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-environments.webp" width="240" alt="trine v3.1.0 環境一覧" />
      </td>
    </tr>
    <tr>
      <td>
        <strong>Remote Terminal</strong><br />
        <sub>透過ガラス操作ボタンと高視認性出力を備えたインタラクティブ PTY ターミナル</sub>
      </td>
      <td align="center">
        <img src="./docs/readme/original-terminal.webp" width="240" alt="オリジナル T3 Code ターミナル" />
      </td>
      <td align="center">
        <img src="./docs/readme/trine-terminal.webp" width="240" alt="trine v3.1.0 リモートターミナル" />
      </td>
    </tr>
  </tbody>
</table>

---

## 最近のリリースハイライト

- **`v3.3.0` — タブレット 4 列トリアージ／Fleet Canvas・3K Liquid Glass 省電力モード・コンテキスト／消費速度 HUD・ゼロブラインド承認・カスタム JSON テーマ**: 2 行タブレットカード暗転・オーブ境界・Usage Limits 戻り／サイドバー切替・未訪問スプリットタブを修正。3 段階の **Liquid Glass 省電力モード**（3K GPU キャッシュ最適化）、**Workflows** 内 **Triage 4-Col**＆ズーム対応 **Fleet Canvas**、**コンテキスト／5 分キャッシュ TTL／`tok/s`** HUD、**クォータ消費速度＆枯渇 ETA**、スレッド別 **CPU/RAM 帰属**、**同一ファイル競合バナー**、**PC 操作中の通知保留**、**ゼロブラインド承認**、シングルペン伏字注釈、**ターミナルスニペット**、**LAN > Tailscale > Relay** ルート優先、Threebot v0.1.72 メモリ／QR ペアリング、差分表示設定、**t3themes.com / VS Code JSON** カスタムテーマを搭載。
- **`v3.2.0` — Tama3code 音声の余裕ベース自動モデル選択・プライマリ Bot 既定送信・相対時刻＆履歴ページネーション**: **音声の実行モデル**（残りクォータに余裕のある主力モデルを自動選択する **自動**・**スレッドの既定モデル**・個別モデル）とプライマリ Threebot Bot を既定とする **音声の送信先** ピッカーを全 11 言語で追加。Tama3code の一覧からサブエージェント・リモート委譲・ワークフローを除外し、接続中ライブ環境優先・強制同期リフレッシュ・環境／プロジェクト／状態／ブランチ／モデル情報・相対時刻・履歴ページネーションに対応。さらにデフォルトリポジトリ URL を `lingmulongtai/trine` へ完全移行。
- **`v3.1.0` — Tama3code ワイヤレス BLE OTA・iOS PiP 減衰物理・全面 Liquid Glass 刷新・リポジトリ移行ブリッジ**: Tama3code 接続時のファームウェア自動確認・通知・SHA-256 検証付きワイヤレス BLE OTA 書き込みに対応。Threebot オーブを移動制限なしの iOS PiP 減衰ドラッグ＋8 種ランダムタップ反応＋共有キャッシュによる 0ms 即時遷移へ進化させ、Bot スレッドをホーム一覧から分離。全 Threebot シート（`/api/machines` 環境選択付き New Bot）と GitHub サインイン、さらにユーザー／Bot 吹き出しを方向付き Liquid Glass へ刷新し、全メインタブの `01` ロゴ＆`Inter-Bold` 統一拡大、待機中バー荒ぶり抑制、新旧リポジトリ両対応アップデートブリッジを搭載。
- **`v3.0.0` — 「trine」ブランド刷新・フローティング Threebot コンパニオン・Look Studio・Gemini Helium 対応**: C1 連続曲線の `01` ロゴマーク、アプリ内ライト／ダークアイコン切替、8 種スキン＆シームレス猫耳／たれ耳＆24 表情＆日英自然文カスタム対応の **Look Studio**、1 タップ直結の Bot チャット、Gemini Helium 使用量＆単価計算を実装。

<details>
<summary><strong>過去のリリース履歴（v2.4.13 〜 v2.4.96）</strong></summary>

- **`v2.4.96`**: 端末の傾きに連動する Apple 品質 AGSL 縁光（静止時 0Hz スリープ）、`WebMessagePort` 直結 30fps ゼロ遅延 ASCII 屈折、System Monitor パフォーマンスタブ軽量化。
- **`v2.4.95`**: QuartzCore 24 タップ Vogel ディスクブラー、`Regular / Clear` 連続透明度調整、全幅対応の四季物理演算コンポーザー、タブレット Device 小窓（PiP）標準化。
- **`v2.4.94`**: 送信待ちキュー・アウトボックス・更新して送信・音声処理待ちをインライン点線バブルへ統一。
- **`v2.4.93`**: 有界凸レンズ AGSL 光学モデル（7 バンド分光色収差）、統一マルチエージェントツリーカード（`MultiAgentPillCard`）、並列比較の推論設定・添付転送。
- **`v2.4.90 〜 v2.4.92`**: マルチモデル並列比較（最大 4 モデル・保存コンボ・Worktree 分離）、Fabric チャット展開フリーズ修正、四季コンポーザーとライブプレビュー。
- **`v2.4.86 〜 v2.4.89`**: チームモード刷新（Full access 標準・サブエージェント階層化）、NotebookLM 級スタディモード＆スタディスタジオ、WhatsApp 風リンクプレビュー、X / Instagram / YouTube 埋め込み＆シネマ動画プレイヤー。
- **`v2.4.77 〜 v2.4.85`**: 正面ハードウェア筐体ポートレート、日英自動切替リリースノート、公式サーバー対応チームモード、Agent Board、PC レス端末ホスト（直結 API / OAuth・Android 操作自動化・LAN/Tailscale QR 共有）、モバイル端末 System Monitor。
- **`v2.4.53 〜 v2.4.76`**: エージェント作成 Android ウィジェット、MCP Tools 設定、Tailscale VPN 自動接続プロンプト、PC / Blender ライブ画面ビューアー＋Parsec 連携、一時チャット、メディアギャラリー、座標再現 `.pptx` ステージ、Liquid Glass 動画 HUD、大幅な省電力＆タイピング高速化、iPad / iOS 完全 Liquid Glass 化。
- **`v2.4.13 〜 v2.4.52`**: オフライン音声認識（`transcribe.cpp` / Cohere Transcribe 2）、13 種のカスタム通知音、半年間システム履歴＆CPU/GPU 温度グラフ、ASCII Animals ライブ背景、GitHub ダッシュボード（`CodexBar-android` 移植）、Android 13+ AGSL Liquid Glass 基盤。

</details>

---

## インストール・ビルド

### Android APK（推奨）

`v*` タグごとに [`.github/workflows/glasscode-android-apk.yml`](.github/workflows/glasscode-android-apk.yml) が署名済みリリース APK（`trine-v*.apk`）と `SHA256SUMS.txt` を自動ビルドします。

1. [Releases](https://github.com/lingmulongtai/trine/releases/latest) ページから **`trine-v3.3.0.apk`** をダウンロード。
2. 必要に応じてチェックサムを確認（`sha256sum -c SHA256SUMS.txt`）し、Android 8.0+（API 26+）端末へインストール。
3. 以降のバージョンはアプリ内自動アップデータから `SHA-256` 検証付きでそのまま更新できます。

> **補足:** **Android 13+（API 33+）** では Jetpack Compose の AGSL `RuntimeShader` によるハードウェア光学屈折が有効になります。Android 12 以下では透過バックドロップブラーへ安全にフォールバックします。

### iOS & iPadOS（TestFlight）

`v*` タグごとに [`.github/workflows/glasscode-ios-testflight.yml`](.github/workflows/glasscode-ios-testflight.yml) が Xcode 26 でビルド・署名し、TestFlight へ自動アップロードします。

### ローカルビルド

**Node.js 22+**・**Java 21 (JDK 21)**・**Android SDK**（iOS は macOS 上の **Xcode 26**）が必要です。

```bash
# 1. 依存パッケージをインストール
pnpm install

# 2. Expo Android ネイティブプロジェクトを生成
cd apps/mobile
APP_VARIANT=production npx expo prebuild --platform android --clean

# 3. リリース APK をビルド
cd android
./gradlew assembleRelease --no-daemon --max-workers=2
```

<details>
<summary><strong>独自フォークで自動リリース CI を使う場合の Secrets</strong></summary>

| Secret 名                   | 用途                                        |
| --------------------------- | ------------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | Base64 エンコードした JKS / PKCS12 鍵ストア |
| `ANDROID_KEYSTORE_PASSWORD` | 鍵ストアパスワード                          |
| `ANDROID_KEY_ALIAS`         | 鍵ストア内のエイリアス名                    |
| `ANDROID_KEY_PASSWORD`      | 鍵パスワード                                |

未設定の場合はデバッグ署名へ自動フォールバックし、そのままインストール可能な APK を生成します。

</details>

---

## ライセンス & クレジット

- 上流 **T3 Code** ライセンス: [LICENSE](./LICENSE) ・ 商標ポリシー: [TRADEMARK.md](./TRADEMARK.md)
- **T3 Code**・**CodexBar-android**・**LiquidGlass-Android-Kit**・**ASCII Animals**・Expo / React Native などのオープンソース技術を活用しています。
