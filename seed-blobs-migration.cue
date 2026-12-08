@extern(embed)

package snapcards

_seedPictures: _ @embed(file="migrations/20261102_pictures_are_objects.sql", type=text)

code: state: migrations: "20261102_pictures_are_objects": operations: [{sql: up: _seedPictures}]

_picturesSameOrigin: _ @embed(file="migrations/20261115_pictures_same_origin.sql", type=text)

code: state: migrations: "20261115_pictures_same_origin": operations: [{sql: {up: _picturesSameOrigin, onComplete: true}}]
