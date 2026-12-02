# TabWatch zsh integration: see .zshenv in this folder.
if [[ -f $TABWATCH_USER_ZDOTDIR/.zprofile ]]; then
  ZDOTDIR=$TABWATCH_USER_ZDOTDIR
  source "$ZDOTDIR/.zprofile"
  ZDOTDIR=$TABWATCH_ZDOTDIR
fi
