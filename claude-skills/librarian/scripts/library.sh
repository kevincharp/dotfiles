#!/usr/bin/env bash
# Arma la biblioteca de estrellas de GitHub con sus listas, sin los Descartados.
# Imprime la ruta de la carpeta temporal; el resultado queda en <carpeta>/library.tsv.
# Vive en un script (y no en SKILL.md) porque Claude Code reemplaza $1, $2... del
# texto de una skill por los argumentos con que se la invoca y rompería el awk.
set -euo pipefail

T=$(mktemp -d)

gh api graphql --paginate -f query='query($endCursor:String){viewer{starredRepositories(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{nameWithOwner description pushedAt isArchived primaryLanguage{name} repositoryTopics(first:5){nodes{topic{name}}}}}}}' \
  --jq '.data.viewer.starredRepositories.nodes[]|[.nameWithOwner,(.primaryLanguage.name//"-"),.pushedAt[:10],(if .isArchived then "archivado" else "-" end),([.repositoryTopics.nodes[].topic.name]|join(",")),((.description//"-")|gsub("[\\t\\n\\r]";" ")|.[:140])]|@tsv' \
  | LC_ALL=C sort > "$T/stars.tsv"

gh api graphql -f query='{viewer{lists(first:50){nodes{name items(first:100){totalCount nodes{... on Repository{nameWithOwner}}}}}}}' \
  --jq '.data.viewer.lists.nodes[]|.name as $l|.items.nodes[]|[.nameWithOwner,$l]|@tsv' > "$T/lists.tsv"

awk -F'\t' '{a[$1]=a[$1] (a[$1]?"; ":"") $2} END{for(k in a) print k"\t"a[k]}' "$T/lists.tsv" \
  | LC_ALL=C sort > "$T/by-repo.tsv"

LC_ALL=C join -t$'\t' -a1 "$T/stars.tsv" "$T/by-repo.tsv" \
  | awk -F'\t' 'NF<7 || $7 !~ /Descartados/' > "$T/library.tsv"

echo "$T"
