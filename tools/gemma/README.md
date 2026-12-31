# AI添削の部品の作り方

`ai/` に入っている小さな AI を、どう作ったか・どう作り直すか・どれくらい正確かの記録です。
**アプリを使うだけなら、ここは読まなくてかまいません。** アプリが読むのは `ai/` だけで、このフォルダーは配信物に含まれていても使われません。

## 考え方：丸ごと入れずに、必要な働きだけを組みこむ

Gemma を丸ごと入れると、いちばん小さな Gemma 3 270M でも 4 ビットで約 150MB あり、しかも日本語の作文の添削はほとんどできません（学習前は、書きまちがいの文を直せたのが 159 文のうち 5 文だけ）。
そこで、次の 5 つをしています。

1. **語彙を絞る。** 26 万語のうち、日本語の作文に使う 5,629 語だけを残す。重みの 6 割を占めていた語の表が、ほとんど無くなる
2. **仕事を絞る。** 「印のついた文節を直す」「問いかけを書く」の 2 つだけを学習させる
3. **見つける仕事は、得意なモデルにまかせる。** 日本語の誤字を見つけるために作られた SB Intuitions のモデルを、子どもの書きまちがいで学習し直して使う
4. **4 ビットに丸める。** 丸めることを見こんで学習する（QAT）ので、丸めても正確さがほとんど落ちない
5. **自由に書かせるだけにしない。** 子どものまちがい方は、だいたい決まっている。1 か所だけ元に戻した形をぜんぶ作り（`ai/edits.js`）、
   Gemma には「どれがいちばん、この文らしいか」の点をつけさせる。小さなモデルは、書くより選ぶほうがずっと得意（学習のとちゅうで比べたとき、正しく直せた場所が 40 のうち 14 から 23 にふえた）。
   問いかけも同じで、場面ごとの問いの型（`ai/asks.js`）から作った候補の中から選ばせる。一から書かせると「数字は、どんなふうに動いていましたか？」のような、文に合わない問いが 4 つに 1 つはまじっていた

| 部品 | もとにしたもの | 大きさ | 中身 |
| --- | --- | --- | --- |
| 見つける係 `finder.bin` | [ja-typo-detector-modernbert-ja-base-70m](https://huggingface.co/sbintuitions/ja-typo-detector-modernbert-ja-base-70m)（MIT） | 20.2 MB | 13 層・12,851 語 |
| 書く係 `writer-*.bin` | [Gemma 3 270M](https://ai.google.dev/gemma/docs/core)（Gemma Terms of Use） | 58.7 MB | 18 層・5,629 語 |
| 文節の区切り `phrases.json` | [BudouX](https://github.com/google/budoux)（Apache-2.0） | 0.02 MB | そのまま |
| 計算 `engine-*.wasm` | このアプリのために書いた C（`engine/engine.c`） | 0.03 MB | relaxed SIMD 版と、ふつうの SIMD 版 |

これとは別に、AI を使わずに直すところ（`ai/rules.js`）があります。「こんにちわ」「行ました」のように**いつでもまちがいと言い切れる書き方**は、975 行の表で直します。

## 表に 1 行足して、賢くする

**いちばん手軽に、いちばん確かに賢くできるところです。** AI の学習はいりません。

### 「いつでもまちがい」を、1 つ足す

1. `data-src/words.tsv` に 1 行書く（`まちがい` と `正しい` をタブで区切る。書き方はファイルの先頭にあります）
2. `node tools/gemma/words.mjs` … 正しい文をまちがいと言ってしまわないかを確かめて、`ai/words.json` を作り直す
3. `npm run build` … いつもどおり。先生の端末には、アプリの更新といっしょに届く（AI の部品の取りこみ直しは起きない）

### 漢字の取りちがえを、1 つ足す

「記**時**を書く」→「記事」のように、同じ読みや似た形の漢字の取りちがえは、`data-src/kanji.tsv` の表から候補を作っています。
直してほしい語が表に無いと、AI はそれを思いつけません。「語」の行に熟語を足して、上と同じ 2 と 3 をしてください。こちらは候補がふえるだけで、どれにするか、直さないでおくかは AI が決めます。

### 問いかけの型を、1 つ足す

「〜に行きました」「くやしかった」のような場面ごとに、どんな問いをかけるかを `data-src/asks-rules.tsv` に書いています。授業でよく使う問いを足すと、そのまま AI の候補になります。

1. `data-src/asks-rules.tsv` に 1 行書く（合図の言葉、助詞、低学年の問い、中・高学年の問い。書き方はファイルの先頭にあります）
2. `node tools/gemma/words.mjs --ask 'お父さんと、海に行きました。'` … その文に出る問いを、書き出さずに見る
3. `node tools/gemma/words.mjs` → `npm run build:fonts`（新しい漢字を使ったとき。画面の字の形がそろう）→ `npm run build`

つらい出来事（病気、別れ、いじめなど）を書いた文には、何もたずねません。見分ける言葉は `ai/asks.js` の `TENDER` にあり、`eval/tender.tsv` の例で、取りちがえていないかを `words.mjs` が確かめます。

### 気をつけること

正しい使い方が 1 つでもある書き方は、`words.tsv` にそのまま入れないこと。「おもちや」は「おもちゃ」のまちがいに見えて、「**おもちや**おせちを食べた」では正しい書き方です。

児童に見せる言葉（「送りがなをたしかめよう」「くっつきの「は」をつかおう」など）も、AI ではなく `ai/rules.js` の `explain` が、直す前と後をくらべて選んでいます。言い方を直したら、`eval/comments.tsv` の例と合っているかを、同じ `words.mjs` が確かめます。

## 正確さ（測り方と結果）

学習に**一度も使っていない**文で測っています（すべて作り物で、児童の作文ではありません）。

- `eval/err.tsv` … まちがいのある文 159
- `eval/ok.tsv` … 正しい文 173
- `eval/tricky.txt` … まぎらわしいけれど正しい文 199（「給食のおばちゃん」「おじいちゃんと行った海」など。同じ文は学習に使っていませんが、**形の似た文は使っている**ので、ほかの 2 つより甘い数字です）
- `eval/essays.json` … 作文 10 本（まちがい 16 か所）。問いかけも、ここで読んで確かめる
- `eval/tune.tsv` … 線引きを決めるときに使った文 101。**上の 4 つとは別**で、ここの数字は下の結果に入れていません
- `eval/tender.tsv`・`eval/comments.tsv` … 問いかけをしない文と、児童に見せる理由の言葉の例（AI は使わず、`words.mjs --check` が見ます）

```bash
node tools/gemma/measure.mjs               # 1 文ずつの数字（1〜2 分）。-v をつけると、できなかった文も出す
node tools/gemma/measure.mjs --essays      # 作文 10 本を読ませて、出てきた提案をぜんぶ出す
node tools/gemma/measure.mjs --quick       # 一部だけ。前より悪くなっていたら失敗で終わる（npm run check と CI が使う）
node tools/gemma/measure.mjs --half 0      # 半分の文だけ。しきい値はこちらで決めて、残りの半分（--half 1）で確かめる
```

（いま測定中です。仕上がった部品で測った結果を、ここに書きます）

**読み取り方。** 半分近くは見のがします。「提案はありませんでした」は「まちがいが無い」という意味ではありません。
だからアプリでは、先生がたしかめて選んだものだけを赤ペンにします。

## 速さとメモリ

（いま測定中です。仕上がった部品で測った結果を、ここに書きます）

## 作り直す手順

4 コアの CPU だけで、合わせて 3 時間ほどです（GPU は要りません）。このフォルダー（`tools/gemma`）で実行します。

```bash
mkdir -p data && cp data-src/* data/
python3 -m venv venv && . venv/bin/activate
pip install torch transformers tokenizers sentencepiece tensorstore sudachipy sudachidict_core budoux pyarrow protobuf
```

1. **もとになるもの**を取ってきて、次の場所に置く
   - `dl/hf/typo-70m/` … 見つける係のもと（Hugging Face）
   - `ckpt/gemma3-270m-it/`・`tokenizer_gemma3.model` … Gemma 3 270M（利用規約への同意が要ります）
   - `corpus/train.ja`・`corpus/azt/`・`dl/snow/*.parquet` … 田中コーパス、青空文庫、やさしい日本語コーパス
   - `dl/gemma4/e4b-qat.gguf`・`llama/` … 作り物の作文を書く教師役（Gemma 4 E4B）と llama.cpp
2. **文をそろえる** … `train/clean_corpus.py` → `train/prep.py` → `train/mkkanji.py`（漢字の表 `data/kanji.tsv`。手で足した語が消えないように、`data-src/kanji.tsv` と見くらべてから写す）
3. **見つける係** … `train/mkdet.py`（正しい文に、子どもの書きまちがいを入れる）→ `train/det_train.py`（ふつうに学習したあと、`--qat` で仕上げ）。
   最後に `train/mkneg.py` で「正しいのに、印がつきやすい文」（ひらがなの名前、「おじいちゃんと行った海」「おばあちゃんちに」など）を作り、混ぜてもう 10 分学習する
4. **書く係の語彙** … `train/gem_vocab.py 40000 10`
5. **問いかけの手本** … `data-src/asks.tsv` と `data-src/asks-context.tsv`（1 組ずつ書いた手本、合わせて 775 組）、`train/qtemplates.py`（型）、`train/gen_essays.py`（教師役が書いた作文と問いかけ）
6. **書く係** … `train/gem_data.py fix …`・`train/gem_data.py ask …` → `train/gem_train.py`（メモリを使いすぎないように、`LD_PRELOAD=libjemalloc.so.2` をつけて走らせる）
7. **計算の部品** … `engine/build.sh`（clang と wasm-ld が要ります）
8. **まとめる** … `engine/pack_tok.py`（語の表）→ `engine/make_assets.py`（`ai/model/` と `ai/manifest.json`）
9. **線引きを合わせる** … 2 つの係の自信をどう合わせて「指摘する・しない」を決めるかは、数字の足し算（ロジスティック回帰）で決めています。
   `train/mkcal.py`（学習とは別の種で作ったまちがい）と `eval/tune.tsv`（手で書いた線引き用の文）→ `train/feat.mjs` → `train/fit.py` で出た数字を、`ai/review.js` の `pick` と `judge` に書く。
   もとの文に、はじめからまちがいがあったところは、`data-src/spots.tsv` で「まちがい」に直してから合わせる
10. **測る** … 上の `measure.mjs`。前より悪くなっていたら、配らないこと

部品が変わると、使う人の画面に、もう一度「AI を準備する」が出ます。中身の変わっていない部品は取りこみ直しません。
また、入れかえるたびに、リポジトリの履歴が部品の大きさだけふえます（GitHub は 1 GB 未満をすすめています）。ためしに作った部品はコミットしないでください。

## 書きまちがいの作り方（`train/kids.py`）

正しい文に、次のようなまちがいを 1〜3 か所入れて学習させています。どのくらいの割合で入れるかは、学年の段階ごとに変えています。

- 助詞の「は・を・へ」（わたし**わ**、本**お**、学校**え**）、助詞のぬけ・重なり・取りちがえ
- 小さい「っ・ゃ・ゅ・ょ」、のばす音、「ず・づ」「じ・ぢ」、てんてん・まる
- 送りがな、同じ読みの漢字の取りちがえ、かな漢字変換のまちがい、打ちまちがい
- 文字のぬけ・よぶんな文字・入れかわり、ローマ字の打ちのこし
- 言い回しのまちがい（「楽しい**かった**」「夢は〜に**なることです**」など）

## 利用条件

- もとにしたものと利用条件は `ai/NOTICE.txt` にまとめています。
- `ai/model/writer-*.bin` は Gemma 3 270M から**変更したもの**です。Gemma Terms of Use（`ai/LICENSE-GEMMA.txt`）と使用禁止ポリシーに従って使ってください。

> Gemma is provided under and subject to the Gemma Terms of Use found at ai.google.dev/gemma/terms
