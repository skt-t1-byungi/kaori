(module
  (import "env" "memory" (memory 1))
  ;; The first row holds the query. Rows are signed bytes, with a length that is a multiple of eight.
  (func (export "dot") (param $row i32) (param $dims i32) (result i32)
    (local $i i32) (local $sum v128)
    (loop $next
      (local.set $sum
        (i32x4.add (local.get $sum)
          (i32x4.dot_i16x8_s
            (v128.load8x8_s (local.get $i))
            (v128.load8x8_s (i32.add (local.get $row) (local.get $i))))))
      (local.set $i (i32.add (local.get $i) (i32.const 8)))
      (br_if $next (i32.lt_u (local.get $i) (local.get $dims))))
    (i32.add
      (i32.add (i32x4.extract_lane 0 (local.get $sum)) (i32x4.extract_lane 1 (local.get $sum)))
      (i32.add (i32x4.extract_lane 2 (local.get $sum)) (i32x4.extract_lane 3 (local.get $sum))))))
