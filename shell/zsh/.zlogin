# TabWatch zsh integration: see .zshenv in this folder. Last file of a login shell.
if [[ -f $TABWATCH_USER_ZDOTDIR/.zlogin ]]; then
  ZDOTDIR=$TABWATCH_USER_ZDOTDIR
  source "$ZDOTDIR/.zlogin"
  ZDOTDIR=$TABWATCH_ZDOTDIR
fi
# Hand ZDOTDIR back to the user (child zsh processes must read their own files, not these).
if [[ $TABWATCH_USER_ZDOTDIR == $HOME ]]; then unset ZDOTDIR; else ZDOTDIR=$TABWATCH_USER_ZDOTDIR; fi
