# Shared by Bash and Zsh. Include ignored and hidden files while skipping bulky directories.
export FZF_DEFAULT_COMMAND="rg --files --hidden --no-ignore --glob '!.git/**' --glob '!node_modules/**' --glob '!target/**'"
